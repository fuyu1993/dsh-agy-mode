# dsh-agy-mode 只读 Custom Agent 模板

本目录提供两份标准只读 Custom Agent 模板，供 `agy` 的 `--agent <name>` 使用，以裁剪固定工具集：

| Agent | 用途 | 工具白名单 |
| --- | --- | --- |
| `dsh-readonly-planner` | 规划档（`planAgent`） | `view_file`、`grep_search`、`find_by_name`、`list_dir` |
| `dsh-diff-reviewer` | 审核档（`reviewAgent`） | `view_file`、`grep_search` |

白名单只包含只读文件与检索工具，不包含任何写文件、命令执行、终端或浏览器自动化工具。

## 显式启用（零侵入）

插件**不会**静默写入你的用户主目录（例如 `~/.gemini/config/agents/`）。请按需手动把所需 agent 目录复制到**目标仓库**的 `.agents/agents/` 下：

```sh
mkdir -p /path/to/your-repo/.agents/agents
cp -R /path/to/dsh-agy-mode/.agents/agents/dsh-readonly-planner /path/to/your-repo/.agents/agents/
cp -R /path/to/dsh-agy-mode/.agents/agents/dsh-diff-reviewer /path/to/your-repo/.agents/agents/
```

然后在插件配置中填写：

- `planAgent`: `dsh-readonly-planner`
- `reviewAgent`: `dsh-diff-reviewer`

留空表示不使用自定义 Agent，行为与旧版一致。若 CLI 不支持 `--agent` 或指定的 agent 未安装，插件会在同一次调用内安全回退到默认 Agent，并记住该状态，不会丢结果或重复记账。

## 关于文件格式

- 每个目录中的 `agent.json` 是路线图约定的声明式模板，工具白名单位于 `customAgentSpec.customAgent.toolNames`。
- 较新的 `agy` CLI 直接从 `.agents/agents/<name>/agent.md` 读取 Markdown + YAML frontmatter 形式的自定义 Agent；因此模板同时提供了白名单一致的 `agent.md`，两者请一起复制。
