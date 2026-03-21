package com.kklsqm.webssh.controller;

import com.kklsqm.webssh.domain.ScheduledTask;
import com.kklsqm.webssh.service.ScheduledTaskService;
import com.kklsqm.webssh.service.TaskSchedulerService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 功能: 定时任务管理
 * 作者: 沙琪马
 */
@Slf4j
@RestController
@RequestMapping("/api/scheduled-tasks")
@RequiredArgsConstructor
public class ScheduledTaskController {

    private final ScheduledTaskService scheduledTaskService;
    private final TaskSchedulerService taskSchedulerService;

    @GetMapping
    public ResponseEntity<?> list() {
        List<ScheduledTask> tasks = scheduledTaskService.list();
        return ResponseEntity.ok(Map.of("success", true, "data", tasks));
    }

    @PostMapping
    public ResponseEntity<?> create(@RequestBody ScheduledTask task) {
        try {
            task.setCreatedAt(LocalDateTime.now());
            task.setEnabled(task.getEnabled() == null || task.getEnabled());
            scheduledTaskService.save(task);
            taskSchedulerService.scheduleTask(task);
            return ResponseEntity.ok(Map.of("success", true, "data", task));
        } catch (Exception e) {
            log.error("创建定时任务失败", e);
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    @PutMapping("/{id}")
    public ResponseEntity<?> update(@PathVariable Long id, @RequestBody ScheduledTask task) {
        try {
            task.setId(id);
            scheduledTaskService.updateById(task);
            ScheduledTask updated = scheduledTaskService.getById(id);
            taskSchedulerService.scheduleTask(updated);
            return ResponseEntity.ok(Map.of("success", true, "data", updated));
        } catch (Exception e) {
            log.error("更新定时任务失败", e);
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<?> delete(@PathVariable Long id) {
        taskSchedulerService.cancelTask(id);
        scheduledTaskService.removeById(id);
        return ResponseEntity.ok(Map.of("success", true));
    }

    @PostMapping("/{id}/run")
    public ResponseEntity<?> runNow(@PathVariable Long id) {
        ScheduledTask task = scheduledTaskService.getById(id);
        if (task == null) return ResponseEntity.badRequest().body(Map.of("success", false, "message", "任务不存在"));
        String result = taskSchedulerService.runNow(task);
        return ResponseEntity.ok(Map.of("success", true, "result", result));
    }

    @PutMapping("/{id}/toggle")
    public ResponseEntity<?> toggle(@PathVariable Long id) {
        ScheduledTask task = scheduledTaskService.getById(id);
        if (task == null) return ResponseEntity.badRequest().body(Map.of("success", false, "message", "任务不存在"));
        task.setEnabled(!Boolean.TRUE.equals(task.getEnabled()));
        scheduledTaskService.updateById(task);
        if (Boolean.TRUE.equals(task.getEnabled())) {
            taskSchedulerService.scheduleTask(task);
        } else {
            taskSchedulerService.cancelTask(id);
        }
        return ResponseEntity.ok(Map.of("success", true, "enabled", task.getEnabled()));
    }
}
