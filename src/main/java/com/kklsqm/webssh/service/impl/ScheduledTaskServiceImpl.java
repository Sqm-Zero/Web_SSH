package com.kklsqm.webssh.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.kklsqm.webssh.domain.ScheduledTask;
import com.kklsqm.webssh.mapper.ScheduledTaskMapper;
import com.kklsqm.webssh.service.ScheduledTaskService;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.List;

@Service
public class ScheduledTaskServiceImpl extends ServiceImpl<ScheduledTaskMapper, ScheduledTask>
        implements ScheduledTaskService {

    @Override
    public List<ScheduledTask> findEnabled() {
        return list(new LambdaQueryWrapper<ScheduledTask>().eq(ScheduledTask::getEnabled, true));
    }

    @Override
    public void updateLastRun(Long id, String result) {
        ScheduledTask task = new ScheduledTask();
        task.setId(id);
        task.setLastRun(LocalDateTime.now());
        // 结果截断到 2000 字符，避免超长
        task.setLastResult(result != null && result.length() > 2000 ? result.substring(0, 2000) + "..." : result);
        updateById(task);
    }
}
