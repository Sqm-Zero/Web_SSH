package com.kklsqm.webssh.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 功能: 命令历史记录
 * 作者: 沙琪马
 * 日期: 2025-01-XX
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@TableName("command_history")
public class CommandHistory {
    @TableId(value = "id", type = IdType.AUTO)
    private Long id;
    private Integer serverId; // 服务器ID
    private String command; // 执行的命令
    private String sessionId; // 会话ID
    private LocalDateTime executedAt; // 执行时间
    private String result; // 命令结果（可选，存储部分输出）
}

