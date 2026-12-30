# @rosmeowtis/dsh-aria2-rpc

DSH 插件：连接**已有的 aria2 JSON-RPC 服务**（HTTP，`/jsonrpc`），为模型提供四个工具。不携带、不启动、不管理 aria2。

| 工具 | 作用 |
| --- | --- |
| `aria2_download` | 提交单文件直链下载，立即返回 GID；可选保存目录、文件名、来源提供的校验和（sha-256 / sha-1 / md5，实际计算由 aria2 执行）、任务级 HTTP 代理。 |
| `aria2_status` | 读取任务状态、进度、速度、文件路径与脱敏错误。 |
| `aria2_list` | 列出 active / waiting / stopped 或全部任务；只读，支持 limit/offset。 |
| `aria2_control` | `pause` / `resume` / `cancel`。取消保留部分文件，不关闭 aria2。 |

> 工具定义的上下文占用： ~400 token。

> `aria2_status` 与 `aria2_list` 中的进度 `progress` 为 0–1 的小数，四舍五入保留两位小数。

配置：设置 → 插件 → Aria2 RPC，可设置 `rpcHost`、`rpcPort`、`rpcSecret` 与 `rpcTimeoutMs`。密钥只保存在本插件自己的配置里（字段为写后不回显）；无密钥时不发送 token。HTTP 不加密，远程连接请仅在可信网络或加密隧道中使用。

设置页的「测试连接」使用当前输入的主机、端口与超时调用 `aria2.getVersion`，无需先保存。密钥框中有内容时使用该临时值，否则使用已保存的插件配置密钥；测试不保存配置、不创建任务，成功显示 aria2 版本，失败显示连通性、超时或鉴权提示。

下载完成或失败时，插件通过 aria2 的 WebSocket 通知向发起会话推送一条消息。只跟踪本进程内由 `aria2_download` 创建的任务；插件重载后，重载前创建的任务不再推送。

插件自身不按访问模式限制创建与控制：只读、工作区内修改、完全权限或计划模式下都能提交 `aria2_download` / `aria2_control` ；原则上和 `web_fetch` 按相同的授权管理。结果未知的修改请求会返回可查询的 GID，不会自动重复提交。

适用于本机已通过其他渠道安装并配置了 Aria2 RPC 服务，且不希望 dsh 又独立部署新的 Aria2 实例的情况。例如后台持续运行 [Motrix](https://github.com/agalwood/Motrix)、 [Rayburst](https://github.com/AnInsomniacy/rayburst) 等提供 Aria2 RPC 接口的下载管理器时。

## 安装

以 `web` 预设举例。装完必须重启该 profile（`dsh web`）：bundle 层在启动时组装。

兼容范围写在 `engines.dsh`：`>=0.3.0-0 <1.0.0-0`，包含 1.0 以前的所有版本与预发布版（如 `0.4.1-alpha.1`）。开发依赖与 `npm test` 在 0.4.0-rc.2 上通过；实际 DSH 宿主运行验证目前只在 0.3.0-rc.1 上做过四个工具、设置页与「测试连接」。范围外的版本会被 DSH 在安装与启动时拒绝并提示用 `dsh plugin allow-version` 单独放行。

npm 渠道（版本受控）：

```sh
dsh plugin --profile web add @rosmeowtis/dsh-aria2-rpc
dsh web
```

GitHub 渠道（跟仓库 HEAD，用于先于发布验证）：

```sh
dsh plugin --profile web add github:Rosmeowtis/dsh-aria2-rpc
```

git 依赖靠 `prepare` 脚本在安装时构建，而 pnpm 默认拦截构建脚本：首次安装会失败并打印一个 `allowBuilds` key，把它写进该 profile 的 `pnpm-workspace.yaml` 后重跑同一条命令。key 里带 commit，仓库有新提交后要按新打印的 key 重新放行。

本地开发：`npm run build` 后在本目录执行 `dsh plugin --profile web add .`。

## 开发

```sh
npm install
npm test   # 构建 + 语法检查 + 模拟 RPC 单元测试（不真实下载）
```
