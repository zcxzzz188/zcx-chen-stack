package com.zcx.chenstack.utils;

import cn.hutool.cache.Cache;
import cn.hutool.cache.CacheUtil;
import cn.hutool.core.lang.Validator;
import cn.hutool.core.util.StrUtil;
import cn.hutool.http.HttpRequest;
import cn.hutool.http.HttpResponse;
import cn.hutool.json.JSONUtil;
import com.zcx.chenstack.domain.entity.IpDetail;
import com.zcx.chenstack.domain.result.IpResult;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.web.util.matcher.IpAddressMatcher;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.stream.Stream;

/** 客户端 IP 与归属地查询。 */
@Component
public class IpUtils {

    private static final String UNKNOWN = "未知";
    private static final String GET_IP_URL = "https://ip9.com.cn/get?ip=";
    private final Cache<String, String> addressCache = CacheUtil.newLRUCache(4096, 24 * 60 * 60 * 1000L);

    // IANA 特殊用途地址不适合查询物理归属地，包括共享、链路本地、文档、基准测试和组播地址。
    private static final List<IpAddressMatcher> RESERVED_RANGES = Stream.of(
            "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8",
            "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24",
            "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24",
            "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
            "::/96", "64:ff9b:1::/48", "100::/64", "100:0:0:1::/64",
            "2001:2::/48", "2001:10::/28", "2001:db8::/32", "3fff::/20", "5f00::/16",
            "fc00::/7", "fe80::/10", "fec0::/10", "ff00::/8")
            .map(IpAddressMatcher::new).toList();

    public String getIp() {
        HttpServletRequest request = WebUtils.getRequest();
        if (request == null) {
            return "unknown";
        }
        String ip = firstIp(request.getHeader("X-Forwarded-For"));
        if (isUnknown(ip)) {
            ip = firstIp(request.getHeader("X-Real-IP"));
        }
        if (isUnknown(ip)) {
            ip = request.getRemoteAddr();
        }
        return "0:0:0:0:0:0:0:1".equals(ip) ? "127.0.0.1" : ip;
    }

    private String firstIp(String value) {
        return value == null ? null : value.split(",", 2)[0].trim();
    }

    private boolean isUnknown(String ip) {
        return StrUtil.isBlank(ip) || "unknown".equalsIgnoreCase(ip);
    }

    private boolean isIpLiteral(String ip) {
        return ip != null && (Validator.isIpv4(ip) || Validator.isIpv6(ip));
    }

    private boolean isReservedIp(String ip) {
        if ("192.0.0.9".equals(ip) || "192.0.0.10".equals(ip)) {
            return false;
        }
        return RESERVED_RANGES.stream().anyMatch(range -> range.matches(ip));
    }

    /** 请求线程只读缓存，绝不发起外部请求。 */
    public String getCachedAddress(String ip) {
        if (!isIpLiteral(ip)) {
            return UNKNOWN;
        }
        if (isReservedIp(ip)) {
            return "内网";
        }
        return StrUtil.blankToDefault(addressCache.get(ip, false), UNKNOWN);
    }

    public String getAddress() {
        return getAddress(getIp());
    }

    public String getAddress(String ip) {
        if (!isIpLiteral(ip)) {
            return UNKNOWN;
        }
        if (isReservedIp(ip)) {
            return "内网";
        }
        return addressCache.get(ip, false, () -> queryAddress(ip));
    }

    String queryAddress(String ip) {
        try (HttpResponse response = HttpRequest.get(GET_IP_URL + ip)
                .setConnectionTimeout(1000).setReadTimeout(2000).setFollowRedirects(false).execute()) {
            String body = response.body();
            if (!response.isOk() || StrUtil.isBlank(body) || !body.trim().startsWith("{")) {
                return UNKNOWN;
            }
            IpResult result = JSONUtil.toBean(body, IpResult.class);
            if (result == null || !Integer.valueOf(200).equals(result.getRet()) || result.getData() == null) {
                return UNKNOWN;
            }
            IpDetail detail = result.getData();
            // 服务未返回所查询的 IP 时不能把出口地址误记为客户端归属地。
            if (!ip.equalsIgnoreCase(detail.getIp())) {
                return UNKNOWN;
            }
            String address = Stream.of(detail.getCountry(), detail.getProv(), detail.getCity(), detail.getArea())
                    .filter(StrUtil::isNotBlank).collect(java.util.stream.Collectors.joining("-"));
            return StrUtil.blankToDefault(address, UNKNOWN);
        } catch (Exception e) {
            return UNKNOWN;
        }
    }
}
