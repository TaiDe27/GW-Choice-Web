# AGENTS.md

## 仓库规则
- `docs/` 目录下的文件永远不上传 GitHub：不要 `git add`、提交或推送其中任何文件（已在 `.gitignore` 中忽略）。

## 统计（Google Analytics 4 / Google Ads）待办
统计事件上线（提交 a650af0）后需要在后台手动完成：
1. GA：等 24 小时左右新事件出现后，到 管理 → 数据显示 → 事件，把 `sign_up`、`milestone_node_3`、`begin_checkout` 标为关键事件（`purchase` 是 GA 自带的，会自动识别）。
2. GA 用户属性：到 管理 → 自定义定义 → 创建自定义维度，范围选「用户」，分别填 `signin_method`、`is_paying`、`lifetime_owner`。建好后报告里才能按这几个属性分组。
3. Google Ads：开户并关联 GA 后，在 目标 → 转化 → 导入 里导入 `purchase`（主要转化）和 `sign_up`、`milestone_node_3`、`begin_checkout`（次要转化）。
