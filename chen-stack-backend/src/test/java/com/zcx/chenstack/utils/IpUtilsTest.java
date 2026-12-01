package com.zcx.chenstack.utils;

import cn.hutool.cache.Cache;
import cn.hutool.cache.impl.LRUCache;
import cn.hutool.http.HttpRequest;
import cn.hutool.http.HttpResponse;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class IpUtilsTest {
    @AfterEach
    void clearRequest() {
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    void prefersFirstForwardedIpThenRealIpThenRemoteAddress() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("172.18.0.1");
        request.addHeader("X-Forwarded-For", " 8.8.8.8 , 10.0.0.1");
        request.addHeader("X-Real-IP", "1.1.1.1");
        request.addHeader("Proxy-Client-IP", "9.9.9.9");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        IpUtils utils = new IpUtils();
        assertEquals("8.8.8.8", utils.getIp());
        request.removeHeader("X-Forwarded-For");
        request.addHeader("X-Forwarded-For", "unknown, 8.8.8.8");
        assertEquals("1.1.1.1", utils.getIp());
        request.removeHeader("X-Real-IP");
        assertEquals("172.18.0.1", utils.getIp());
        request.setRemoteAddr("0:0:0:0:0:0:0:1");
        assertEquals("127.0.0.1", utils.getIp());
    }

    @ParameterizedTest
    @ValueSource(strings = {"10.0.0.1", "172.16.0.1", "172.18.0.1", "172.31.255.255",
            "192.168.1.1", "127.2.3.4", "::1", "0:0:0:0:0:0:0:1", "::ffff:192.168.1.1",
            "0.0.0.0", "100.64.0.1", "100.127.255.255", "169.254.0.1", "192.0.2.1",
            "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "255.255.255.255",
            "fc00::1", "fd12::1", "fe80::1", "ff02::1", "2001:db8::1", "3fff::1", "::"})
    void reservedAddressesNeverMakeExternalRequests(String ip) {
        try (var http = mockStatic(HttpRequest.class)) {
            IpUtils utils = new IpUtils();
            assertEquals("内网", utils.getAddress(ip));
            assertEquals("内网", utils.getCachedAddress(ip));
            http.verifyNoInteractions();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "unknown", "localhost", "999.1.1.1", "8.8.8.8&ip=1.1.1.1"})
    void invalidInputsDoNotResolveDnsOrMakeHttpRequests(String ip) {
        try (var http = mockStatic(HttpRequest.class)) {
            assertEquals("未知", new IpUtils().getAddress(ip));
            http.verifyNoInteractions();
        }
    }

    @Test
    void queriesExplicitPublicIpWithTimeoutsAndCachesResult() {
        HttpRequest request = mock(HttpRequest.class, RETURNS_SELF);
        HttpResponse response = mock(HttpResponse.class);
        when(request.execute()).thenReturn(response);
        when(response.isOk()).thenReturn(true);
        when(response.body()).thenReturn("{\"ret\":200,\"data\":{\"ip\":\"8.8.8.8\",\"country\":\"美国\",\"city\":\"测试\"}}");
        try (var http = mockStatic(HttpRequest.class)) {
            http.when(() -> HttpRequest.get("https://ip9.com.cn/get?ip=8.8.8.8")).thenReturn(request);
            IpUtils utils = new IpUtils();
            assertEquals("未知", utils.getCachedAddress("8.8.8.8"));
            http.verifyNoInteractions();
            assertEquals("美国-测试", utils.getAddress("8.8.8.8"));
            assertEquals("美国-测试", utils.getAddress("8.8.8.8"));
            assertEquals("美国-测试", utils.getCachedAddress("8.8.8.8"));
            verify(request).setConnectionTimeout(1000);
            verify(request).setReadTimeout(2000);
            verify(request).setFollowRedirects(false);
            verify(request).execute();
            verify(response).close();
            Cache<?, ?> cache = (Cache<?, ?>) ReflectionTestUtils.getField(utils, "addressCache");
            assertEquals(86400000L, cache.timeout());
        }
    }

    @Test
    void timeoutIsCachedWithoutRetry() {
        HttpRequest request = mock(HttpRequest.class, RETURNS_SELF);
        when(request.execute()).thenThrow(new RuntimeException("timeout"));
        try (var http = mockStatic(HttpRequest.class)) {
            http.when(() -> HttpRequest.get("https://ip9.com.cn/get?ip=8.8.4.4")).thenReturn(request);
            IpUtils utils = new IpUtils();
            assertEquals("未知", utils.getAddress("8.8.4.4"));
            assertEquals("未知", utils.getAddress("8.8.4.4"));
            verify(request).execute();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"<html>429</html>", "{broken", "{\"ret\":500}",
            "{\"ret\":200,\"data\":{\"ip\":\"1.1.1.1\",\"city\":\"杭州\"}}"})
    void invalidOrMismatchedResponsesCannotBecomeLocations(String body) {
        HttpRequest request = mock(HttpRequest.class, RETURNS_SELF);
        HttpResponse response = mock(HttpResponse.class);
        when(request.execute()).thenReturn(response);
        when(response.isOk()).thenReturn(true);
        when(response.body()).thenReturn(body);
        try (var http = mockStatic(HttpRequest.class)) {
            http.when(() -> HttpRequest.get("https://ip9.com.cn/get?ip=8.8.8.8")).thenReturn(request);
            assertEquals("未知", new IpUtils().getAddress("8.8.8.8"));
        }
    }

    @Test
    void cacheReadsDoNotWaitForPublicLookupAndExpiredEntriesAreRefetched() throws Exception {
        IpUtils utils = spy(new IpUtils());
        LRUCache<String, String> cache = new LRUCache<>(4, 86400000L);
        ReflectionTestUtils.setField(utils, "addressCache", cache);
        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        doAnswer(call -> {
            entered.countDown();
            assertTrue(release.await(3, TimeUnit.SECONDS));
            return "测试归属地";
        }).when(utils).queryAddress("8.8.8.8");
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var lookup = executor.submit(() -> utils.getAddress("8.8.8.8"));
            assertTrue(entered.await(3, TimeUnit.SECONDS));
            try {
                assertEquals("未知", executor.submit(() -> utils.getCachedAddress("8.8.8.8")).get(1, TimeUnit.SECONDS));
                assertEquals("内网", executor.submit(() -> utils.getAddress("172.18.0.1")).get(1, TimeUnit.SECONDS));
            } finally {
                release.countDown();
            }
            assertEquals("测试归属地", lookup.get(3, TimeUnit.SECONDS));
            cache.put("8.8.8.8", "过期值", 1);
            Thread.sleep(20);
            assertEquals("未知", utils.getCachedAddress("8.8.8.8"));
            assertEquals("测试归属地", utils.getAddress("8.8.8.8"));
            verify(utils, times(2)).queryAddress("8.8.8.8");
        }
    }
}
