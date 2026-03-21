package com.kklsqm.webssh.controller;

import com.kklsqm.webssh.domain.CommandHistory;
import com.kklsqm.webssh.service.CommandHistoryService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 功能: 命令历史控制器
 * 作者: 沙琪马
 * 日期: 2025-01-XX
 */
@RestController
@RequestMapping("/api/command-history")
@RequiredArgsConstructor
@Slf4j
public class CommandHistoryController {

    private final CommandHistoryService commandHistoryService;

    /**
     * 获取命令历史
     */
    @GetMapping("/server/{serverId}")
    public ResponseEntity<Map<String, Object>> getHistory(
            @PathVariable Integer serverId,
            @RequestParam(defaultValue = "50") int limit) {
        try {
            List<CommandHistory> history = commandHistoryService.getHistoryByServer(serverId, limit);
            return ResponseEntity.ok(Map.of("success", true, "data", history));
        } catch (Exception e) {
            log.error("获取命令历史失败", e);
            return ResponseEntity.ok(Map.of("success", false, "message", e.getMessage()));
        }
    }

    /**
     * 搜索命令历史
     */
    @GetMapping("/server/{serverId}/search")
    public ResponseEntity<Map<String, Object>> searchHistory(
            @PathVariable Integer serverId,
            @RequestParam String keyword,
            @RequestParam(defaultValue = "20") int limit) {
        try {
            List<CommandHistory> history = commandHistoryService.searchHistory(serverId, keyword, limit);
            return ResponseEntity.ok(Map.of("success", true, "data", history));
        } catch (Exception e) {
            log.error("搜索命令历史失败", e);
            return ResponseEntity.ok(Map.of("success", false, "message", e.getMessage()));
        }
    }

    /**
     * 清除命令历史
     */
    @DeleteMapping("/server/{serverId}")
    public ResponseEntity<Map<String, Object>> clearHistory(@PathVariable Integer serverId) {
        try {
            commandHistoryService.clearHistory(serverId);
            return ResponseEntity.ok(Map.of("success", true, "message", "命令历史已清除"));
        } catch (Exception e) {
            log.error("清除命令历史失败", e);
            return ResponseEntity.ok(Map.of("success", false, "message", e.getMessage()));
        }
    }
}

