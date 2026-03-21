# 实现计划：Web SSH 三大扩展功能

**日期：** 2026-03-13
**分支：** feature/extensions
**功能：** A-定时任务调度 / B-服务器分组标签 / D-在线文件编辑器

---

## 技术栈约束

- 后端：Spring Boot 3.5.4 + MyBatis-Plus 3.5.9 + JSch
- 前端：原生 HTML/CSS/JS（无框架），xterm.js，STOMP/SockJS
- 数据库：MySQL 8.0
- 无需新增 Maven 依赖（Spring Boot 自带 `@Scheduled`）

---

## 功能 B：服务器分组标签（最简单，先做）

### B-1：数据库迁移 - 添加 tags 字段

**文件：** `sql/migration_add_server_tags.sql`

```sql
ALTER TABLE servers ADD COLUMN tags VARCHAR(500) DEFAULT NULL COMMENT '标签，逗号分隔';
```

**验证：** 执行 SQL 后 `DESCRIBE servers` 能看到 tags 字段

---

### B-2：后端 - SshService 实体添加 tags 字段

**文件：** `src/main/java/com/kklsqm/webssh/domain/SshService.java`

在现有字段后添加：
```java
private String tags; // 标签，逗号分隔，如 "生产,web"
```

**验证：** 编译通过

---

### B-3：后端 - ServerController 支持标签过滤

**文件：** `src/main/java/com/kklsqm/webssh/controller/ServerController.java`

读取现有文件，在列表查询接口添加 `?tag=xxx` 过滤参数：
```java
@GetMapping
public ResponseEntity<?> list(@RequestParam(required = false) String tag) {
    // 若 tag 不为空，用 LambdaQueryWrapper 过滤 tags LIKE %tag%
}
```

**验证：** `GET /api/servers?tag=生产` 只返回含该标签的服务器

---

### B-4：前端 - 服务器卡片显示标签 + 标签过滤栏

**文件：** `src/main/resources/static/index.html`
**文件：** `src/main/resources/static/js/main.js`

- index.html：在服务器列表区域上方添加标签过滤栏 HTML
- main.js：
  - 保存/编辑服务器表单添加 tags 输入框
  - 渲染服务器卡片时显示标签 badge
  - 点击标签过滤栏时调用 `GET /api/servers?tag=xxx`

**验证：** 页面能看到标签 badge，点击可过滤

---

## 功能 D：在线文件编辑器（依赖现有文件管理）

### D-1：引入 Monaco Editor CDN

**文件：** `src/main/resources/static/index.html`

在 `</head>` 前添加：
```html
<script src="https://cdn.jsdelivr.net/npm/monaco-editor@0.45.0/min/vs/loader.js"></script>
```

**验证：** 页面加载不报错

---

### D-2：后端 - 文件读取接口

**文件：** `src/main/java/com/kklsqm/webssh/controller/FileUploadController.java`

添加两个接口：
```java
// 读取文件内容（文本）
@GetMapping("/{id}/file/content")
public ResponseEntity<?> readFileContent(@PathVariable Long id, @RequestParam String path)

// 保存文件内容
@PostMapping("/{id}/file/content")
public ResponseEntity<?> saveFileContent(@PathVariable Long id,
    @RequestParam String path, @RequestBody Map<String, String> body)
```

后端通过 SFTP `ChannelSftp` 读写文件内容（复用 FileTransferService）。

**验证：** `GET /api/servers/1/file/content?path=/etc/hostname` 返回文件内容

---

### D-3：FileTransferService 添加读写方法

**文件：** `src/main/java/com/kklsqm/webssh/service/FileTransferService.java`

添加：
```java
public String readFileContent(SshService server, String path) throws Exception
public void saveFileContent(SshService server, String path, String content) throws Exception
```

使用 `ChannelSftp` 的 `get(path)` 和 `put(inputStream, path)` 实现。

**验证：** 单元测试或手动调用接口验证

---

### D-4：前端 - 文件管理器添加"编辑"按钮和编辑器弹窗

**文件：** `src/main/resources/static/index.html`

添加编辑器 Modal：
```html
<div id="fileEditorModal" class="hidden">
  <div class="modal-box" style="width:80vw;height:80vh">
    <div class="modal-header">
      <span id="editorFileName"></span>
      <button id="saveFileBtn">保存</button>
      <button id="closeEditorBtn">关闭</button>
    </div>
    <div id="monacoContainer" style="height:calc(100% - 50px)"></div>
  </div>
</div>
```

**文件：** `src/main/resources/static/js/main.js`

- 文件列表行添加"编辑"按钮（仅文本文件显示，判断扩展名）
- 点击"编辑"：调用 `GET /api/servers/{id}/file/content?path=xxx`，初始化 Monaco Editor
- 点击"保存"：调用 `POST /api/servers/{id}/file/content`

**验证：** 能打开文件、修改内容、保存后 SSH 进服务器确认内容已变更

---

## 功能 A：定时任务调度（最复杂，最后做）

### A-1：数据库迁移 - 创建定时任务表

**文件：** `sql/migration_add_scheduled_tasks.sql`

```sql
CREATE TABLE scheduled_tasks (
  id        BIGINT NOT NULL AUTO_INCREMENT,
  server_id INT NOT NULL COMMENT '关联服务器ID',
  name      VARCHAR(100) NOT NULL COMMENT '任务名称',
  command   TEXT NOT NULL COMMENT '执行命令',
  cron_expr VARCHAR(100) NOT NULL COMMENT 'Cron表达式',
  enabled   TINYINT(1) DEFAULT 1 COMMENT '是否启用',
  last_run  DATETIME DEFAULT NULL COMMENT '上次执行时间',
  last_result TEXT DEFAULT NULL COMMENT '上次执行结果',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```

**验证：** 表创建成功

---

### A-2：后端 - 实体类 ScheduledTask

**文件：** `src/main/java/com/kklsqm/webssh/domain/ScheduledTask.java`

```java
@Data @NoArgsConstructor @AllArgsConstructor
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
```

---

### A-3：后端 - Mapper + Service

**文件：** `src/main/java/com/kklsqm/webssh/mapper/ScheduledTaskMapper.java`
**文件：** `src/main/java/com/kklsqm/webssh/service/ScheduledTaskService.java`
**文件：** `src/main/java/com/kklsqm/webssh/service/impl/ScheduledTaskServiceImpl.java`

标准 MyBatis-Plus CRUD，额外方法：
```java
List<ScheduledTask> findEnabled(); // 查询所有启用的任务
void updateLastRun(Long id, String result); // 更新执行结果
```

---

### A-4：后端 - 动态调度引擎

**文件：** `src/main/java/com/kklsqm/webssh/service/TaskSchedulerService.java`

使用 Spring `ThreadPoolTaskScheduler` + `ConcurrentHashMap<Long, ScheduledFuture<?>>` 管理任务：

```java
@Service
public class TaskSchedulerService {
    private final ThreadPoolTaskScheduler scheduler;
    private final Map<Long, ScheduledFuture<?>> futures = new ConcurrentHashMap<>();

    // 注册任务
    public void scheduleTask(ScheduledTask task) { ... }
    // 取消任务
    public void cancelTask(Long taskId) { ... }
    // 应用启动时加载所有启用任务
    @PostConstruct
    public void loadAll() { ... }
}
```

执行时通过 `SSHConnectionManager` 建立临时连接执行命令，结果写回 `last_result`。

**验证：** 启动应用后，数据库中 enabled=1 的任务按 cron 自动执行

---

### A-5：后端 - REST 控制器

**文件：** `src/main/java/com/kklsqm/webssh/controller/ScheduledTaskController.java`

```
GET    /api/scheduled-tasks              列出所有任务
POST   /api/scheduled-tasks              创建任务（同时注册到调度器）
PUT    /api/scheduled-tasks/{id}         更新任务（重新注册）
DELETE /api/scheduled-tasks/{id}         删除任务（取消调度）
POST   /api/scheduled-tasks/{id}/run     立即执行一次
PUT    /api/scheduled-tasks/{id}/toggle  启用/禁用
```

**验证：** Postman 测试各接口

---

### A-6：前端 - 定时任务管理页面

**文件：** `src/main/resources/static/index.html`

在侧边栏添加"定时任务"导航项，对应新的 section：
- 任务列表表格（名称、服务器、Cron、状态、上次执行、操作）
- 创建/编辑任务 Modal（选择服务器、填写命令、填写 Cron 表达式）
- 操作按钮：立即执行、启用/禁用、删除

**文件：** `src/main/resources/static/js/main.js`

添加定时任务相关的 JS 函数（CRUD + 立即执行 + 状态切换）

**验证：** 能创建任务，任务按时执行，页面显示上次执行结果

---

## 执行顺序

```
B-1 → B-2 → B-3 → B-4
D-1 → D-3 → D-2 → D-4
A-1 → A-2 → A-3 → A-4 → A-5 → A-6
```

建议按 B → D → A 顺序实现，复杂度递增，每个功能独立可测试。

---

## 提交规范

```
feat(tags): 添加服务器分组标签功能
feat(editor): 添加在线文件编辑器
feat(scheduler): 添加定时任务调度功能
```
