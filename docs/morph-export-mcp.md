# 使用文档：Morph 面板 / 导出 GLB 压缩 / MCP

## 1. 编辑器 Morph 面板

入口：编辑器左侧 **Face → Morph**。面板加载 490 个表情预设
（`src/app/morph-expressions.json`，懒加载），分类：basic 40、micro 126、
asymmetric 72、compound 63、viseme 37、reaction 28、milestone 24、
weird 56、state 24、dynamic 20。权重经 ARKit 51 通道换算到 raw rig 施加，
点击即实时变形。

- **搜索**：顶部搜索框按中文名/英文名/id/分类过滤。
- **收藏**：点星标收藏，`fav` 分类只看收藏；收藏存浏览器 localStorage，
  刷新不丢。
- **过渡 tween**：默认 600ms，可调 200–2000ms，easeInOut；过渡中点击
  新表情以当前插值点为起点打断重定向，不跳变。
- **序列**：`A-->B`（A 后接 B）、`A-B(keep)`（保持叠加）、`A-B-A-B`
  （循环往返）；reaction/dynamic 类自带时间曲线（峰值+回落）。
- **组合权重**（UE5 式五模式）：Additive 叠加 / Replace 替换 /
  Override 覆盖 / Multiply 相乘 / Max 取大；表情权重 0..1 饱和累加，
  软界 tanh 防爆。
- **头部微调区**：245 项注册表滑杆（眼/眉/鼻/口唇/牙舌/耳/发/皮肤等），
  三层 clamp；标签预计 Δmm 已按实测系数标定（眼部中位数 0.39）。
- **重置**：一键回中性（带过渡）。

注：490 预设权重为组合初值并经几何全量+分层像素抽查验证施加与方向，
未与真人逐项对拍；viseme 为音素学口型组合。

## 2. 导出 GLB 与压缩

编辑器导出 GLB 含拟合体型、骨骼、材质与可见服装（每顶点至多 4 个蒙皮
权重；实时布料不导出）。分发前可用压缩工具减小体积：

```bash
node scripts/qa/glb-compress.mjs <in.glb> <out.glb> [--exp-bits=14]
```

- 属性与 morph target 量化（KHR_mesh_quantization）+ 每 bufferView
  meshopt 编码（EXT_meshopt_compression）。
- morph target 名称/权重/稀疏性保留，外部查看器仍可按名播放表情；
  查看器须提供 meshopt 解码器（three.js：`setMeshoptDecoder`）。
- 输出 JSON 报告 `{before, after, ratio, maxErrorByRole, ...}`，
  以 maxError 核对量化误差再分发。
- 检查 morph 结构：`scripts/qa/glb-morphs.mjs`（独立 inspector，
  含合成测试 `tests/rig/glb-compress.test.mjs`）。
- 含授权模板数据的 GLB 输出继承原授权，压缩不改变可再分发性。

## 3. MCP 三件套

三件：**编辑器**（localhost:5848）、**Companion**（127.0.0.1:5868，
`npm run companion`）、**MCP server**（`mcp/server.mjs`，stdio）。
任一断开，外部预览/MCP 即不可用。

启动与配对：

1. `npm run dev` 起编辑器（大堆：`NODE_OPTIONS=--max-old-space-size=4096`），
   另起 Companion。
2. 编辑器 **Settings → Integrations → AI assistant (MCP)**，勾
   **Allow editor control**，点 **Enable MCP**，批准 Companion 连接。
3. **Copy instructions** 取得一次性配对码（5 分钟有效），MCP 客户端
   调 `humanoit_pair` 配对；配对后先 `humanoit_inspect` 看状态。
4. Settings 开着时编辑器 busy，关 Settings 才可编辑；一次一操作。

表情工具（6）：`list / set / blend / sequence / get / reset`
（与面板同一套 490 预设、tween 与组合模式）。工具总数以配对后
`tools/list` 为准（约 69）。

Windows/WSL：`HUMANOIT_MCP_BIND` 可配置绑定地址；Settings 有
Windows + WSL 区与 **Copy WSL command**，脚本 `mcp/wsl-setup.sh`。
WSL mirrored 网络模式可直连 localhost；NAT 模式须 bind `0.0.0.0`
且防火墙只放行 WSL 虚拟网卡。详见 [browser-and-mcp.md](browser-and-mcp.md)。

注：无头环境配对弹窗未跑通，端到端调用以真机浏览器配对为准。
