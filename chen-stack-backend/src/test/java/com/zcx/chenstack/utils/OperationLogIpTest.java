package com.zcx.chenstack.utils;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zcx.chenstack.aspect.OperationLog;
import com.zcx.chenstack.aspect.OperationLogAspect;
import com.zcx.chenstack.domain.dto.OperationlogMessage;
import com.zcx.chenstack.domain.entity.SysOperationlog;
import com.zcx.chenstack.domain.entity.SysRole;
import com.zcx.chenstack.domain.entity.SysUser;
import com.zcx.chenstack.rabbitmq.OperationlogProducer;
import com.zcx.chenstack.rabbitmq.RabbitMqListener;
import com.zcx.chenstack.service.SysOperationlogService;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.reflect.MethodSignature;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OperationLogIpTest {
    @OperationLog(module = "用户管理", description = "测试查询")
    public String sampleQuery() {
        return "ok";
    }

    @Test
    void aspectOnlyReadsCacheAndIncludesIpPreparationInElapsedTime() throws Throwable {
        OperationLogAspect aspect = new OperationLogAspect();
        IpUtils utils = mock(IpUtils.class);
        OperationlogProducer producer = mock(OperationlogProducer.class);
        ReflectionTestUtils.setField(aspect, "ipUtils", utils);
        ReflectionTestUtils.setField(aspect, "operationlogProducer", producer);
        ReflectionTestUtils.setField(aspect, "objectMapper", new ObjectMapper());
        when(utils.getIp()).thenReturn("8.8.8.8");
        when(utils.getCachedAddress("8.8.8.8")).thenAnswer(call -> {
            Thread.sleep(50);
            return "未知";
        });
        ProceedingJoinPoint point = mock(ProceedingJoinPoint.class);
        MethodSignature signature = mock(MethodSignature.class);
        when(point.getSignature()).thenReturn(signature);
        when(signature.getMethod()).thenReturn(getClass().getMethod("sampleQuery"));
        when(signature.getDeclaringType()).thenReturn(OperationLogIpTest.class);
        when(point.getArgs()).thenReturn(new Object[0]);
        when(point.proceed()).thenReturn("ok");
        SysUser user = mock(SysUser.class);
        SysRole role = mock(SysRole.class);
        when(role.getRole()).thenReturn("admin");
        when(user.getSysRoles()).thenReturn(List.of(role));
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/user/admin/page");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        try (var security = mockStatic(SecurityUtils.class)) {
            security.when(SecurityUtils::getUser).thenReturn(user);
            assertEquals("ok", aspect.around(point));
            ArgumentCaptor<OperationlogMessage> message = ArgumentCaptor.forClass(OperationlogMessage.class);
            verify(producer).sendOperationlogMessage(message.capture());
            assertEquals("8.8.8.8", message.getValue().getIp());
            assertEquals("未知", message.getValue().getAddress());
            assertTrue(message.getValue().getTime() >= 40);
            verify(utils, never()).getAddress();
            verify(utils, never()).getAddress(anyString());
        } finally {
            RequestContextHolder.resetRequestAttributes();
        }
    }

    @Test
    void consumerSavesBeforeLookupAndUpdatesOnlyLocationWithoutRetryOnUpdateFailure() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), SysOperationlog.class);
        RabbitMqListener listener = new RabbitMqListener();
        SysOperationlogService service = mock(SysOperationlogService.class);
        IpUtils utils = mock(IpUtils.class);
        ReflectionTestUtils.setField(listener, "sysOperationlogService", service);
        ReflectionTestUtils.setField(listener, "ipUtils", utils);
        doAnswer(call -> {
            SysOperationlog record = call.getArgument(0);
            assertEquals("未知", record.getAddress());
            record.setId(123);
            return null;
        }).when(service).insertOperationlogRecord(any());
        when(utils.getAddress("8.8.8.8")).thenReturn("美国");
        when(service.update(any(LambdaUpdateWrapper.class))).thenThrow(new RuntimeException("update failed"));
        assertDoesNotThrow(() -> listener.receiveOperationlogMessage(Map.of("ip", "8.8.8.8", "address", "未知")));
        var order = inOrder(service, utils);
        order.verify(service).insertOperationlogRecord(any());
        order.verify(utils).getAddress("8.8.8.8");
        order.verify(service).update(argThat((LambdaUpdateWrapper<SysOperationlog> wrapper) ->
                wrapper.getSqlSet().startsWith("address=") && wrapper.getSqlSegment().contains("id =")));
        verify(service, times(1)).insertOperationlogRecord(any());
    }
}
