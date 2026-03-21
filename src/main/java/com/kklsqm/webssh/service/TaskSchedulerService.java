package com.kklsqm.webssh.service;

import com.jcraft.jsch.ChannelExec;
import com.jcraft.jsch.Session;
import com.kklsqm.webssh.common.SSHConnectionManager;
import com.kklsqm.webssh.domain.ScheduledTask;
import com.kklsqm.webssh.domain.SshService;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.support.CronTrigger;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.stereotype.Service;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ScheduledFuture;

@Slf4j
@Service
@RequiredArgsConstructor
public class TaskSchedulerService {

    private final ScheduledTaskService scheduledTaskService;
    private final SshServiceService sshServiceService;
    private final SSHConnectionManager connectionManager;

    private final ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();
    private final Map<Long, ScheduledFuture<?>> futures = new ConcurrentHashMap<>();

    @PostConstruct
    public void init() {
        scheduler.setPoolSize(5);
        scheduler.setThreadNamePrefix("task-scheduler-");
        scheduler.initialize();
        loadAll();
    }

    @PreDestroy
    public void destroy() {
        scheduler.shutdown();
    }

    public void loadAll() {
        List<ScheduledTask> tasks = scheduledTaskService.findEnabled();
        tasks.forEach(this::scheduleTask);
        log.info("已加载 {} 个定时任务", tasks.size());
    }

    public void scheduleTask(ScheduledTask task) {
        cancelTask(task.getId());
        if (!Boolean.TRUE.equals(task.getEnabled())) return;
        try {
            CronTrigger trigger = new CronTrigger(task.getCronExpr());
            ScheduledFuture<?> future = scheduler.schedule(() -> executeTask(task), trigger);
            futures.put(task.getId(), future);
            log.info("定时任务已注册: [{}] cron={}", task.getName(), task.getCronExpr());
        } catch (Exception e) {
            log.error("注册定时任务失败: [{}] {}", task.getName(), e.getMessage());
        }
    }

    public void cancelTask(Long taskId) {
        ScheduledFuture<?> future = futures.remove(taskId);
        if (future != null) future.cancel(false);
    }

    public String runNow(ScheduledTask task) {
        return executeTask(task);
    }

    private String executeTask(ScheduledTask task) {
        log.info("执行定时任务: [{}] command={}", task.getName(), task.getCommand());
        SshService server = sshServiceService.getById(task.getServerId());
        if (server == null) {
            String err = "服务器不存在: serverId=" + task.getServerId();
            scheduledTaskService.updateLastRun(task.getId(), err);
            return err;
        }
        String connectionId = null;
        try {
            connectionId = createConnection(server);
            Session session = connectionManager.getSession(connectionId);
            if (session == null) throw new RuntimeException("无法获取SSH会话");

            String result = execCommand(session, task.getCommand());
            scheduledTaskService.updateLastRun(task.getId(), result);
            return result;
        } catch (Exception e) {
            String err = "执行失败: " + e.getMessage();
            scheduledTaskService.updateLastRun(task.getId(), err);
            log.error("定时任务执行异常: [{}]", task.getName(), e);
            return err;
        } finally {
            if (connectionId != null) connectionManager.closeConnection(connectionId);
        }
    }

    private String createConnection(SshService server) {
        if ("key".equals(server.getAuthType()) && server.getPrivateKey() != null) {
            return connectionManager.createConnection(
                    server.getHost(), server.getPort(), server.getUsername(),
                    server.getPassword(), server.getPrivateKey(), server.getPassphrase());
        }
        return connectionManager.createConnection(
                server.getHost(), server.getPort(), server.getUsername(), server.getPassword());
    }

    private String execCommand(Session session, String command) throws Exception {
        ChannelExec channel = (ChannelExec) session.openChannel("exec");
        channel.setCommand(command);
        channel.setErrStream(System.err);
        try (InputStream in = channel.getInputStream();
             BufferedReader reader = new BufferedReader(new InputStreamReader(in))) {
            channel.connect(10000);
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append("\n");
                if (sb.length() > 4096) { sb.append("...(输出截断)"); break; }
            }
            return sb.toString().trim();
        } finally {
            if (channel.isConnected()) channel.disconnect();
        }
    }
}
