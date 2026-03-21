package com.kklsqm.webssh.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 功能: 定时任务
 * 作者: 沙琪马
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@TableName("scheduled_tasks")
public class ScheduledTask {
    @TableId(value = "id", type = IdType.AUTO)
    private Long id;
    private Integer serverId;
    private String name;
    private String command;
    private String cronExpr;
    private Boolean enabled;
    private LocalDateTime lastRun;
    private String lastResult;
    private LocalDateTime createdAt;
}
