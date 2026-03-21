# Web SSH 网页版终端连接工具

[![License](https://img.shields.io/github/license/yourusername/pokedex-mobile)](https://github.com/Sqm-Zero)
[![Platform](https://img.shields.io/badge/Platform-iOS%20|%20Android-green)](https://github.com/Sqm-Zero)

## 项目简介

这是一个简单的Web SSH客户端，采用STOMP协议版本，允许用户通过浏览器直接连接和管理远程服务器。

## 开源社区

- **CSDN**: [沙琪马 CSDN](https://blog.csdn.net/iku_n?type=blog)
- **Github**: [沙琪马 Github](https://github.com/Sqm-Zero)


## 功能特点

- **远程SSH连接**：远程连接终端，支持远程SSH连接，测试连接判断远程服务器是否正常。
- **SSH密钥认证**：支持使用SSH私钥进行身份认证，更加安全便捷。
- **命令历史记录**：自动记录执行的命令，支持查询和搜索历史命令。
- **文件管理**：支持远程文件管理，支持上传、下载、删除、创建目录、重命名等功能。
- **服务器监控**：实时监控服务器性能指标（CPU、内存、磁盘），Docker容器管理。
- **自定义背景图片**：支持自定义终端背景图片。
- **多标签终端**：支持多个SSH会话标签页管理。

## 技术栈

- **前端框架**：html、css、js
- **类型系统**：Java、springboot、websocket、STOMP、MySQL
- **本地存储**：localStorage

## 安装与使用

### 环境要求

- JDK 24
- SpringBoot3.5.4

### 获取代码

```bash
git clone https://github.com/Sqm-Zero/Web_SSH.git
cd web-ssh
```

### 运行项目

```bash
mvn clean install
mvn spring-boot:run
```

### 数据库迁移

首次运行或升级后，需要执行数据库迁移脚本：

```sql
-- 添加SSH密钥支持
source sql/migration_add_ssh_key_support.sql;

-- 添加命令历史表
source sql/migration_add_command_history.sql;
```

详细功能说明请参考 [FEATURES.md](./FEATURES.md)

## 展示效果

首页
![首页](./img/home.png)
![首页](./img/home-link.png)

仪表盘
![仪表盘](./img/Dashboard.png)
![Docker](./img/docker.png)

文件管理
![文件管理](./img/Snipaste_2025-08-27_17-38-06.png)
![文件管理](./img/Snipaste_2025-08-27_17-47-16.png)
![文件属性](./img/Snipaste_2025-08-27_17-47-46.png)
设置
![设置](./img/Snipaste_2025-08-27_17-38-18.png)