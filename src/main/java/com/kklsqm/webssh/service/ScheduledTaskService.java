package com.kklsqm.webssh.service;

import com.baomidou.mybatisplus.extension.service.IService;
import com.kklsqm.webssh.domain.ScheduledTask;

import java.util.List;

public interface ScheduledTaskService extends IService<ScheduledTask> {
    List<ScheduledTask> findEnabled();
    void updateLastRun(Long id, String result);
}
