package com.kklsqm.webssh.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.kklsqm.webssh.domain.CommandHistory;
import com.kklsqm.webssh.mapper.CommandHistoryMapper;
import com.kklsqm.webssh.service.CommandHistoryService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 功能: 命令历史服务实现
 * 作者: 沙琪马
 * 日期: 2025-01-XX
 */
@Service
@Slf4j
public class CommandHistoryServiceImpl extends ServiceImpl<CommandHistoryMapper, CommandHistory> implements CommandHistoryService {

    @Override
    public void saveCommand(Integer serverId, String sessionId, String command) {
        if (command == null || command.trim().isEmpty()) {
            return;
        }
        
        CommandHistory history = new CommandHistory();
        history.setServerId(serverId);
        history.setSessionId(sessionId);
        history.setCommand(command.trim());
        history.setExecutedAt(LocalDateTime.now());
        
        try {
            save(history);
            log.debug("保存命令历史: serverId={}, command={}", serverId, command);
        } catch (Exception e) {
            log.warn("保存命令历史失败: {}", e.getMessage());
        }
    }

    @Override
    public List<CommandHistory> getHistoryByServer(Integer serverId, int limit) {
        LambdaQueryWrapper<CommandHistory> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(CommandHistory::getServerId, serverId)
                .orderByDesc(CommandHistory::getExecutedAt)
                .last("LIMIT " + limit);
        return list(wrapper);
    }

    @Override
    public List<CommandHistory> searchHistory(Integer serverId, String keyword, int limit) {
        LambdaQueryWrapper<CommandHistory> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(CommandHistory::getServerId, serverId)
                .like(CommandHistory::getCommand, keyword)
                .orderByDesc(CommandHistory::getExecutedAt)
                .last("LIMIT " + limit);
        return list(wrapper);
    }

    @Override
    public void clearHistory(Integer serverId) {
        LambdaQueryWrapper<CommandHistory> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(CommandHistory::getServerId, serverId);
        remove(wrapper);
        log.info("清除服务器 {} 的命令历史", serverId);
    }
}

