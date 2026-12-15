# M2 真实收藏验收

2026-12-14，Windows x64，Node.js 26.13、Rust 1.100、WebView2 158、Ollama 0.40.18。使用项目原创版画的临时副本和独立的 `studio.tasteos.test` 测试档案，未导入用户的个人收藏。没有调用付费模型。

## 操作与结果

| 检查 | 实测结果 |
| --- | --- |
| Windows 多选和文件夹 | 通过系统文件对话框选中两个中文文件名的 JPEG。递归导入包含子目录的 5 个文件，新增 1 件、失败 1 件、按内容跳过 3 件。缩略图可解码 |
| 损坏与缺失 | 修复损坏项后可单独重试。移动原图后重启，旧缩略图和备注仍在，重新定位后恢复。Rust 测试确认内容不匹配时不会改绑 |
| 拖放路径 | 测试包发送 Tauri 拖入与放下事件，列表中间放入缺失文件，2 件成功、1 件失败。额外的发送权限仅在测试配置中启用 |
| 离线使用 | 未启动 Ollama 时可导入、看图、取色、保存备注、检索、移除和恢复。取消模型确认后未进入分析流程。移除后原件仍在 |
| 本机模型 | 先指定不存在的模型，失败项可以单独重试。改为已安装的 qwen3.5:9b 后，在实际桌面授权框确认 1 件，得到四项特征和画面依据。按媒介分组时已分析作品与待分析作品分开 |
| 切换档案 | 示例界面没有个人作品。切回后可继续查看，重启后可按备注找到作品。M1 的纠正、剪贴板、原生导出、数据库锁定恢复与清空测试再次通过 |
| 独立程序 | 运行 `npm run build:desktop` 构建成功。打开正式版，确认我的收藏、示例体验、选择文件夹和导入图片入口，正常退出，退出码 0 |

桌面测试使用 Playwright 连接 WebView2，配合 Windows 原生对话框自动化。检查了 1280 × 860 下的空收藏、作品排列、采样色板、模型确认范围、详情页和备注操作。修复了三件作品偶尔挤到两列的问题，并加了列位置断言。测试未记录页面异常或控制台错误。

## 复测命令

`npm test` 的 6 项前端逻辑测试、`cargo test --manifest-path src-tauri/Cargo.toml --offline` 的 5 项离线测试均通过。第 6 项 Rust 测试需要真实模型，默认跳过，本次另行执行并通过。

常规 `npm run test:desktop` 验证两条流程，不要求部署模型。若需要复测真实视觉分析，先在一个终端执行 `npm run vision`，保持本机服务运行。在另一个终端执行以下命令。

```powershell
cargo test --manifest-path src-tauri/Cargo.toml local_vision -- --ignored --nocapture
$env:TASTEOS_VISION_TEST = "1"
npm run test:desktop
Remove-Item Env:TASTEOS_VISION_TEST
```

本机默认模型目录返回空列表，日志显示 `bad manifest`。已通过 `npm run vision -- -PrepareOnly` 在独立目录复制并校验已有权重，再按脚本相同的环境参数启动仅监听本机、禁用云端的 Ollama。验证完成后已停止测试服务、清理权重副本。下次按需重新准备。

本次独立模型测试耗时约 45 秒，包含首次推理和第二次缓存检查。花卉样图被分类为对称、插画、平涂、颗粒。输出是模型的观察，未验证审美准确率。接口实现参考 [Ollama 视觉输入](https://docs.ollama.com/capabilities/vision) 和 [结构化输出](https://docs.ollama.com/capabilities/structured-outputs)。

## 未验证与边界

- 未实测鼠标从资源管理器拖入窗口的完整物理操作。测试覆盖 Tauri 事件到数据库和界面更新。
- 桌面导入实测使用 JPEG，Rust 测试另覆盖 PNG。未逐项实测 WebP、GIF、BMP、超大图库或断电恢复。
- 以主色或模型返回的同一特征标签分组。没有推断用户喜恶。个人偏好校准与候选卡片属于 M3。
