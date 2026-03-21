package com.kklsqm.webssh.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.conditions.query.LambdaQueryChainWrapper;
import com.jcraft.jsch.JSch;
import com.jcraft.jsch.Session;
import com.kklsqm.webssh.domain.SshService;
import com.kklsqm.webssh.service.SshServiceService;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * 功能:  服务器管理
 * 作者: 沙琪马
 * 日期: 2025/8/19 19:58
 */
@RestController
@RequestMapping("/api/servers")
@Slf4j
public class ServerController {

    @Resource
    private SshServiceService serverService;

    /**
     * 获取服务器列表，支持按标签过滤
     */
    @GetMapping
    public ResponseEntity<List<SshService>> getServers(
            @RequestParam(required = false) String tag) {
        log.info("获取服务器列表, tag={}", tag);
        List<SshService> servers;
        if (tag != null && !tag.isBlank()) {
            servers = serverService.list(
                new LambdaQueryWrapper<SshService>()
                    .like(SshService::getTags, tag)
            );
        } else {
            servers = serverService.list();
        }
        return ResponseEntity.ok(servers);
    }

    /**
     * 添加服务器
     */
    @PostMapping
    public ResponseEntity<Map<String, Object>> addServer(@RequestBody SshService server) {
        log.info("添加服务器: {}", server);
        try {
             Optional.ofNullable(new LambdaQueryChainWrapper<SshService>(serverService.getBaseMapper())
                    .eq(SshService::getHost, server.getHost())
                    .eq(SshService::getPort, server.getPort())
                    .one())
                    .ifPresent(
                            s -> server.setId(s.getId())
                    );

            serverService.saveOrUpdate(server);
            return ResponseEntity.ok(Map.of("success", true, "id", server.getId()));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                    .body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    /**
     * 删除服务器
     */
    @DeleteMapping("/{id}")
    public ResponseEntity<Map<String, Object>> deleteServer(@PathVariable Long id) {
        log.info("删除服务器: {}", id);
        try {
            serverService.removeById(id);
            return ResponseEntity.ok(Map.of("success", true));
        } catch (Exception e) {
            return ResponseEntity.badRequest()
                    .body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    /**
     * 测试服务器连接
     */
    @PostMapping("/test")
    public ResponseEntity<Map<String, Object>> testConnection(@RequestBody SshService server) {
        try {
            JSch jsch = new JSch();
            Session session = jsch.getSession(server.getUsername(), server.getHost(), server.getPort());
            
            java.util.Properties config = new java.util.Properties();
            config.put("StrictHostKeyChecking", "no");
            
            // 支持密钥认证和密码认证
            String authType = server.getAuthType();
            if (authType != null && "key".equals(authType) && server.getPrivateKey() != null && !server.getPrivateKey().trim().isEmpty()) {
                try {
                    // 使用密钥认证
                    String privateKey = server.getPrivateKey();
                    String passphrase = server.getPassphrase();
                    if (passphrase != null && !passphrase.trim().isEmpty()) {
                        jsch.addIdentity("key", privateKey.getBytes(), null, passphrase.getBytes());
                    } else {
                        jsch.addIdentity("key", privateKey.getBytes(), null, null);
                    }
                    config.put("PreferredAuthentications", "publickey,password");
                } catch (Exception e) {
                    log.warn("私钥认证失败，回退到密码认证: {}", e.getMessage());
                    // 回退到密码认证
                    if (server.getPassword() != null && !server.getPassword().trim().isEmpty()) {
                        session.setPassword(server.getPassword());
                        config.put("PreferredAuthentications", "password,keyboard-interactive");
                    }
                }
            } else {
                // 使用密码认证
                if (server.getPassword() != null && !server.getPassword().trim().isEmpty()) {
                    session.setPassword(server.getPassword());
                    config.put("PreferredAuthentications", "password,keyboard-interactive");
                }
            }
            
            session.setConfig(config);
            session.connect(5000); // 5秒超时
            session.disconnect();

            return ResponseEntity.ok(Map.of("success", true, "message", "连接测试成功"));
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("success", false, "message", "连接测试失败: " + e.getMessage()));
        }
    }
}