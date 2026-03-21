package com.kklsqm.webssh.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.IService;
import com.kklsqm.webssh.domain.CommandHistory;

import java.util.List;

/**
 * 功能: 命令历史服务接口
 * 作者: 沙琪马
 * 日期: 2025-01-XX
 */
public interface CommandHistoryService extends IService<CommandHistory> {
    /**
     * 保存命令历史
     */
    void saveCommand(Integer serverId, String sessionId, String command);

    /**
     * 获取服务器的命令历史
     */
    List<CommandHistory> getHistoryByServer(Integer serverId, int limit);

    /**
     * 搜索命令历史
     */
    List<CommandHistory> searchHistory(Integer serverId, String keyword, int limit);

    /**
     * 清除服务器的命令历史
     */
    void clearHistory(Integer serverId);
}

