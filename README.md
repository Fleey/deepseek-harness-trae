# dsh-trae2api

用 Trae 企业版账号在 DeepSeek Harness（DSH）里聊天、发图片、查额度。聊天只需要个人访问令牌（PAT），无需安装 Trae 客户端或搭建中转服务。

## 安装和连接

支持 DSH 0.3.x（从 `0.3.0-rc.2` 起）和 0.4.x（从 `0.4.0-rc.1` 起）。

1. 在 DSH 侧栏打开 **插件 → 添加插件**，输入 `dsh-trae2api` 安装 npm 发布版。也可以粘贴本地 `.tgz` 文件的绝对路径。已有旧版时，请先在插件页卸载旧版。
2. 在 Trae 企业版控制台生成个人访问令牌（PAT）。
3. 打开 DSH 的 **设置 → 模型 → Trae**，粘贴令牌，点击 **保存**。令牌保存在 DSH 凭据库中。
4. 看到 **已连接** 后，在聊天框的模型菜单中选择 **Trae** 下的模型。支持调整思考强度的模型会在同一菜单里显示可选档位。

**公司使用私有化部署时**，请在保存令牌前展开 **部署地址**，填入公司的接口地址。只有控制台使用不同域名时，才需要另填控制台地址。两个地址都可以向管理员索取。使用公网企业版时留空即可。

![Trae 模型设置中的个人访问令牌、企业控制台账号和连接状态](https://github.com/user-attachments/assets/3d35d44e-dd11-44ce-a370-ec186e44f0fb)

<details>
<summary>在 Web 版使用命令行安装或卸载</summary>

以下命令适用于 `web` 配置，按需选择一条。桌面版请使用上面的插件页面。

```sh
# 从 npm 安装
dsh plugin --profile web add dsh-trae2api

# 安装本地包，在下载目录执行，文件名以实际版本为准
dsh plugin --profile web add ./dsh-trae2api-0.13.4.tgz

# 卸载
dsh plugin --profile web remove dsh-trae2api
```

已发布的安装包可在 [GitHub Releases](https://github.com/Fleey/deepseek-harness-trae/releases) 下载。

</details>

## 常用功能

要**发图片**，先选支持图片的模型，再把图片拖进聊天框。

### 查看剩余额度

把鼠标移到模型菜单旁的剩余百分比上，可以查看额度明细，点击即可刷新。要查看企业席位用量，请在 Trae 设置里填写控制台邮箱和密码。仅支持 SSO 登录的企业暂时无法查询席位用量。

![聊天框下方的 Trae 剩余额度和悬停时显示的席位、按量及合计额度](https://github.com/user-attachments/assets/174f1592-8132-432f-ab31-cfc6d1f3f96c)

### 下一步卡片

回答结束后，可以勾选建议、补充要求，再一起发送。默认交给子会话处理，也可以切回当前会话。生成卡片会额外调用一次模型，可在 Trae 设置里关闭。

![下一步卡片中的可选建议和补充要求输入框](https://github.com/user-attachments/assets/bbefde18-3309-40ee-99f0-9bf9b5904592)

插件默认向 Trae 上报建议卡片的展示和采纳情况，包括采纳的建议文本。启用 Trae 隐私模式后会停止上报。也可以在当前 profile 的 `cordis.patch.yml` 中关闭统计，保留卡片功能。

```yaml
- id: trae2api
  config:
    reportCue: false
```

### 分享对话和文件

用 Trae 完成一轮对话后，打开会话顶部的 **Trae** 标签页即可分享对话。在本机运行的会话还可以分享 Markdown 和 HTML 文件。要撤回链接，请在 **我的分享** 里关闭或删除它。

**分享前请检查内容。** 拿到链接的人无需登录即可查看。对话可能包含思考过程、工具调用和输出。文件可能包含同目录下引用的图片、样式和脚本。请勿分享令牌、内部资料或未经确认的代码。

## 常见问题

| 遇到的问题 | 怎么处理 |
| --- | --- |
| 连接失败，提示 `30021` | 先核对报错中的域名和签发令牌的部署是否一致，再检查 PAT 是否有效。 |
| 模型看不到图片，提示 `[image omitted]` | 更新到 0.13.4 或更高版本，确认选择了支持图片的模型。内置列表里的 `GLM-5.3-Flash` 支持图片，`GLM-5.3` 只支持文本。长对话里较早的图片可能受到请求大小限制，可重新上传。 |
| 模型报 `4023` 或提示找不到模型 | 重载插件以刷新模型列表，再选择当前可用的模型。 |
| 仍然无法使用 | [提交问题](https://github.com/Fleey/deepseek-harness-trae/issues/new)，附上 DSH 和插件版本、模型名称、复现步骤及脱敏后的报错。请勿贴出令牌或密码。 |

## 本地开发

```sh
npm install
npm run typecheck
npm run build
npm run build:test
npm test
```

测试使用模拟的 Trae 响应，无需真实账号。运行 `npm pack` 可以生成本地安装包。
