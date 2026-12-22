# Imagen 图片、动图与视频接入设计

2026-12-22 · 接入设计与验收记录 · 基线为 Imagen 1.5.1、DSH 0.3.0-rc.4。协议测试使用模拟服务，不代表已通过真实服务验证。

第 1 至 2 节记录配置决策，第 3 至 6 节说明协议目标和工具设计。第 7 至 8 节区分本地验收和仍需实测的部分。

## 1. 已确认的约束

- 先讨论完整方案，再一次实现并验收。不要让用户为了补齐遗漏的模型能力反复升级、重配。
- 继续由 `imagen` 技能按需启用生成工具。此次接入不新增系统提示词，不取消技能前置。技能描述说明是什么、何时加载；技能正文只保留有用的创作指导；工具说明写用法；参数说明只写字段作用。文案短而准确，不堆补丁，不写调用示例。实施前先审英文原文。
- 技能正文只收录特定情形下会改变做法的信息或方法。精简时保留判断条件、操作和纠错路径；没有实际作用的句子直接删去。
- 保留少量已知型号的自动配置。未知型号可以选择协议、复用能力预设并调整差异，不要求维护者追着型号更新。
- **用户设置默认值，模型可逐次自主覆盖。** 质量、复杂度、分辨率都遵循这一规则。模型应先满足用户在当前对话中的明确要求。插件实际按「本次显式参数 → 用户为当前模型选择的值 → 服务商默认值」解析，不从自然语言中再猜一次。单次覆盖不回写设置。
- **隐藏选择器不撤销模型的参数使用权。** 模型支持分辨率时，即使用户隐藏了会话里的分辨率选择器，工具仍可指定分辨率。选择器可见性、能力开关和默认值分开存储。
- 设置页沿用 DSH 官方模型配置页的主题与交互。实施时以当时安装的官方页面为准，优先复用公开组件、样式变量和已有操作，只替换媒体模型特有的字段。不另做一套视觉风格。
- 以用户要求的假设设计 Grok 视频接入：目标服务商支持官方协议和能力。不将该假设写成实测结果，也不把截图中的价格写进插件。

## 2. 新型号怎样接入

**已确认的方向：** 协议和能力预设可复用。已知 ID 只辅助首次预填，不能作为白名单。即使拿掉所有 ID 匹配规则，用户仍能配置同样的请求。用户可以保存、复用、导入和导出自己的能力预设；预设不包含凭据。

| 配置对象 | 决定什么 | 不应决定什么 |
| --- | --- | --- |
| 连接 | 基础地址、凭据、鉴权方式（默认 Bearer）、默认协议、怎样获取模型列表 | 不能假定一个中转站的全部模型都用同一种生成协议 |
| 模型 ID | 原样发给服务商的名称；可从列表选，也可手填 | 不强制改名、切换地址或协议 |
| 协议 | 如何提交、传图、查询进度、解析并下载结果 | 不枚举可用型号，不根据协议猜测鉴权方式 |
| 能力预设 | 能处理的输入、输出、字段、单位、取值和组合限制 | 不能替用户决定单次创作参数 |
| 模型设置 | 选择或复用预设、调整服务商差异、配置默认值 | 不修改其他模型，也不让刷新列表覆盖手动设置 |

### 用户实际需要做多少事

1. **同协议、同能力的新模型：** 从服务商获取列表或手填 ID，复用现有模型设置，换 ID 即可。复制的是能力和默认值，不复制密钥。可以一次给多个 ID 选择同一预设。
2. **同协议、能力有差异：** 只改差异，例如增加 `1440p`、把时长上限改成 30 秒、关闭参考音频。范围、档位不能又被工具、前端或请求代码里的第二份硬编码拦住。该协议必须已经知道如何传这些字段。
3. **同一模型、不同网关：** 每条模型记录可覆盖连接的默认协议。比如原生 Gemini 和 OpenAI 兼容网关可以使用同一个模型 ID，但只有实际能传递的字段才出现在工具里。
4. **全新协议：** 若上传、鉴权、任务状态或结果结构不同，需要新的协议适配器，或使用已支持协议的网关。不能靠给模型增加几个选项就宣称能调用。一个新增适配器可以服务一批模型。

模型列表只负责发现。当前的 `/models` 读取逻辑只取 ID，不能从中推断是否支持 GIF、首尾帧或 8K。若服务商提供可验证的能力元数据，可用来预填；缺失时沿用连接预设，仍不明确才让用户选一次。已有配置优先，不按名字包含 `video`、`quality` 等字样猜测。不得用付费生成来探测协议或自动试错。

### 内部约束

协议适配器声明自己能收发的字段和不可绕过的约束。预设提供可调整的能力数据，用户只需改差异。设置页、会话选择器、技能、工具 Schema、提交前校验和请求序列化都读取同一份解析结果。参数表中不能出现「能选却发不出去」的字段。

会话选定模型后，工具直接反映可用能力，不要求模型先调用查询工具、传服务商名称或自行拼请求。把模型、协议、默认值和能力绑定到本次任务；切换模型不得改变已提交的任务。不同会话、同名模型和不同连接互不串用。

## 3. 七个模型的覆盖范围

改造前只支持通用 OpenAI 兼容图片请求、基础 GIF 和单独的 ComfyUI 工作流。下表是调研时的接入目标，不是运行时型号白名单。

| 模型 ID | 已有路径与缺口 | 本次设计应覆盖 |
| --- | --- | --- |
| `gpt-image-2.6` | 通用生图、编辑；未找到这个裸 ID 独立的官方规格 | 使用通用图片预设，默认勾选图片输入，仅输出静态图片；保留原 ID，不映射到其他变体 |
| `gpt-image-2.6-flare` | 基础生图、编辑、GIF | 质量、复杂度、透明背景、遮罩、标注、格式、压缩、GIF 帧控制、SVG |
| `gpt-image-2.6-sunburst` | 同上 | 与 Flare 共用协议与相同能力定义，保留各自默认值 |
| `gemini-nano-banana-3` | 兼容网关可走通用路径，未实现原生 Gemini | 原生生图、多图编辑、1K 至 8K、自定义尺寸、放大、软遮罩和二值遮罩、RGBA、图层分解、分层 SVG |
| `grok-imagine-image-2.0` | 未实现原生图片参数和编辑格式 | 分辨率、宽高比、质量、多图编辑、批量与结果解析 |
| `grok-imagine-image-quality` | 官方自 2026-11-02 起转到 2.0 的 `low` 档 | 保留旧 ID 和兼容语义，不当成更高画质，不另写适配器 |
| `grok-imagine-video-1.5` | 当前不支持视频 | 文生、图生、参考图、首尾帧、关键帧、音频、音色、异步任务和 MP4 交付 |

### 协议与约束

- **OpenAI Images**：生成与编辑分开，保留现有 JSON 生成、multipart 编辑和 URL/Base64 返回兼容性。Flare、Sunburst 的 `quality` 为 `auto/low/medium/high/xhigh/max`，`complexity` 为 `low/medium/high`。透明输出用 PNG 或 WebP；压缩用于 JPEG 或 WebP。遮罩定义可改区域，标注层表达修改意图，两者语义不同。GIF 支持 2 至 16 帧，默认 9；每帧 20 至 2000 毫秒，默认 200，按 10 毫秒取整。GIF 不和遮罩、自定义压缩或部分帧流式输出混用。校验帧尺寸与总像素预算，不能直接套静态图预设。[生图指南](https://developers.openai.com/api/docs/guides/image-generation) · [编辑接口](https://developers.openai.com/api/reference/resources/images/methods/edit)
- **Gemini**：原生 `generateContent` 按内容部分传入图片和文字，解析返回的媒体部分，不假设存在 OpenAI 的 `data[]`。支持最多 14 张参考图。区分 `1K/2K/4K/8K` 档位与自定义 `WIDTHxHEIGHT`，后者有独立的像素和比例限制。直接放大、遮罩编辑、RGBA 分层、`SVG_LAYERING` 需要分别处理输入与输出，不能用普通生图提示词冒充。原生协议、兼容网关和不同鉴权方式要分别验证。[Google 接入指南](https://docs.cloud.google.com/gemini/platform/models/guides/gemini-nano-banana-3) · [型号规格](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3)
- **Grok Images**：同样使用 `/v1/images/generations` 和 `/v1/images/edits`，但请求传 `aspect_ratio` 和 `resolution`，编辑用 JSON 的 `image` 或 `images`，不能照搬 OpenAI 的 `size` 和表单。2.0 支持最多 5 张编辑来源图，质量 `auto/low/medium`。REST 列出 `1k/1.5k/2k`，生成指南只列 `1k/2k`，应允许按连接调整。比例包含 `9:19.5`，不能沿用只允许整数的校验。支持 URL、Base64 返回及服务商支持的异步结果。[图片接口](https://docs.grok.com/developers/rest-api-reference/inference/images) · [生成指南](https://docs.grok.com/developers/model-capabilities/images/generation) · [旧 ID 迁移说明](https://docs.grok.com/developers/migration/imagine-image-quality-nov-2)
- **Grok Videos**：`POST /v1/videos/generations` 返回 `request_id`，由插件轮询 `GET /v1/videos/{request_id}`。处理 `pending/done/failed`、进度、审核结果和空 URL；完成后立即下载 `video.url` 指向的临时 MP4。此型号不支持已有视频的编辑或续写。[规格](https://docs.grok.com/developers/model-capabilities/video/overview) · [生成指南](https://docs.grok.com/developers/model-capabilities/video/generation) · [视频接口](https://docs.grok.com/developers/rest-api-reference/inference/videos)

**Grok 视频的图片角色不能靠张数推断。** `first_frame` 对应 `image`，用于让原图动起来，沿用原图比例；`images` 对应 `reference_images`，用于参考角色或场景，不固定首帧。`last_frame` 固定结尾；首尾引用同一张图可引导循环。最多 4 个中间关键帧，每个包含图和片内时间点。按官方组合规则校验，不把固定帧和参考图一律设为互斥。

默认 8 秒，范围 1 至 15 整秒。纯文字和单首帧支持 480p、720p、1080p；参考模式最多 14 张参考图、最高 720p。默认生成声音，可请求静音；最多 3 个参考音色，预设音色与需单独授权的自带音频分开处理。提交前检查组合冲突，不能把用户明确要求的 1080p 静默降到 720p。

## 4. 参数与默认值

只保留 `imagen_generate` 和 `imagen_task` 两个生成相关工具。现有工作流工具独立保留。日常文生图或文生视频只填 `prompt` 即可；编辑补上需要的图；不增加查询能力、创建任务、手动轮询、下载等必经调用。

- 工具 Schema 用 `default` 表达当前有效默认值，宿主在参数省略时也要真正应用它。没有用户默认值时，按协议省略或明确发 `auto`，两者不总是等价。保留显式 `false` 和合法的 `0`。
- **选项**只允许列出的值；**候选**提供常用值，同时允许合法的自定义值。GPT 自定义尺寸按像素对齐和范围检查，Gemini 区分档位与宽高，Grok 图片和视频用各自档位，ComfyUI 继续读工作流绑定。
- 不再给所有请求套用「短边像素 × 默认 1:1」。未指定尺寸的编辑优先保留原图比例。自动尺寸不应误报尺寸不符。`resolution` 与 `aspect_ratio` 冲突时先校验，不静默拉伸或裁剪。
- `type` 只在存在多种输出时出现，候选集合为 `image/gif/svg/video` 中实际支持的**选项**。`format` 仅区分静态栅格编码。纯视频模型无需 `type` 或 `count`。
- 旧配置的普通图片默认 2 张，新模型的普通图片、GIF 和视频默认 1 份。用户可为支持批量生图的模型另设数量。

## 5. 技能和工具英文评审稿

沿用现有技能加载、会话恢复和切换模型后的工具刷新机制。按当前模型实际支持的能力选取段落。文案调整时对比实际发送给模型的文本和工具 Schema。

**技能描述变体**

> Load to generate or edit images, animated GIFs, or SVGs.

> Load to generate videos from text or images.

**技能正文修订稿**。对照[现有正文](skills/imagen/SKILL.md)保留具体方法。以下标题便于评审，不要求每个模型都有这些章节。

```markdown
# Exact text

Quote on-image text verbatim, including capitalization and line breaks. Assign each text block to its location.

# References and layout

When combining references, identify them in input order. State what to take from each and which image controls the layout.

If an existing image already establishes the geometry and viewpoint, reuse it. Otherwise, when placement must be exact, sketch or composite the layout first. Use generation to refine the appearance.

If objects overlap ambiguously, work from back to front. Check the base when you can see it, then draw the foreground directly over it, keeping scale and alignment fixed.

If the geometry is wrong, correct the sketch or swap the reference before adding more prompt detail.

# Local edits

Use a mask to define the editable area. Use a separate markup layer to point out a target without drawing on the source.

# Video references

To animate a still, pin it as the first frame. To reuse its subject in a new shot, supply it as a reference instead.

For a loop based on a still, pin the same image at both ends. Plan the motion to return to the starting pose and direction.

# Motion review

When checking a loop, compare the last few frames with the first few. Matching endpoints can still hide a pause or a sudden reversal.
```

按句裁剪：只有能输入图片时才给构图方法；遮罩、标注、固定首尾帧各自按能力出现。动图与视频只有在能查看连续帧时才显示循环检查方法，不能把封面或稀疏抽帧当成完整播放检查。草稿、分层和抽帧都不是普通生成的前置步骤。没有适用方法时不写通用套话。

**工具说明**

- `imagen_generate`：Generate with the selected model or workflow. Wait for the completion notice if the task continues in the background.
- `imagen_task`：Retrieve or cancel a task, or inspect sampled frames.

**参数说明草稿**。下表是跨模型全集，不是任何单个模型的参数表。枚举、范围、默认值优先由 Schema 表达，组合约束由宿主落实。所有图片位置共用本地路径、会话附件 ID、至少八位的唯一 SHA-256 前缀；调用时只说明一次。原有历史引用仍能解析。

| 参数 | 英文说明 | 适用范围或映射 |
| --- | --- | --- |
| `prompt` | Desired content or changes. | 按任务判断是否必需 |
| `images` | Ordered input images. | 编辑来源、参考图；视频中不锁首帧 |
| `type` | Output type. | 多输出模型 |
| `count` | Number of outputs. | 支持多份输出时 |
| `resolution` | Output resolution. | 单位随模型确定 |
| `aspect_ratio` | Width-to-height ratio. | 取值随协议确定 |
| `quality` | Rendering quality. | 不同协议各自的档位 |
| `complexity` | Planning effort before rendering. | GPT Image |
| `background` | Background mode. | 与后台运行设置相互独立 |
| `mask` | Mask defining the editable region. | 编辑遮罩，按协议处理透明度和尺寸 |
| `markup` | Annotation overlay guiding the edit. | 标注层 |
| `format` | Raster image format. | PNG、JPEG、WebP 等 |
| `compression` | Output compression level. | 支持压缩的编码 |
| `frame_count` | Number of GIF frames. | GIF |
| `frame_duration` | GIF frame delay in milliseconds. | 映射 `frame_duration_ms` |
| `task` | Image processing operation. | Gemini 放大、分层等 |
| `duration` | Video duration in seconds. | 视频 |
| `first_frame` | Image that starts the video. | 固定首帧 |
| `last_frame` | Image that ends the video. | 固定尾帧 |
| `keyframes` | Images pinned to specific times. | 图像引用和秒数 |
| `audio` | Generate an audio track. | 映射 `generate_audio` |
| `voices` | Voice references for speakers. | 映射 `reference_audios` |

`imagen_task` 保留 `task_id`、`action`（`get/cancel/frames`）和抽帧用的 `image_index`。查询历史结果不依赖当前选中的模型是否能生成该类型。只有支持视觉输入的对话模型才接收用于检查的帧。

## 6. 任务与交付

**原件和预览分开。** 先保存原始媒体，再生成适合 DSH 的预览。不能把宿主规范化后的图片当成 8K 原件，也不能因封面失败丢掉已保存的视频。每份产物单独关联原件、预览与元数据，避免某一项失败后错配。文本模型拿简短摘要和可复用的引用，不把 Base64 或视频内容写进上下文。

| 输出 | 用户收到 | 视觉模型收到 |
| --- | --- | --- |
| 普通图、超大图 | 可下载的原尺寸原件和预览 | 适合视觉输入的预览 |
| GIF | GIF 原件、播放、下载 | 首帧，按需抽帧 |
| SVG | 可编辑原件、安全渲染的预览；不直接执行返回的标记 | 栅格预览 |
| MP4 | 保留声音的原件，支持播放、暂停、拖动、音量、全屏、下载 | 首帧，按需抽帧 |
| 分层图 | 各图层原件及合成预览 | 合成预览 |

延续前台等待、超时转后台、立即后台、完成通知、部分成功与按会话恢复。异步任务保存上游 ID 和所属连接，重连只查询或重新下载，不重复提交计费请求。提交响应丢失且无法证明未创建时，明确告知状态未知。区分本地停止等待和服务商真正取消，不承诺停止扣费。

DSH 的 `saveFileStream`、`readFileStream` 可保存和读取原始文件。限制下载大小与时间，校验格式，跨域下载不得转发服务商密钥。会话媒体路由校验任务归属，视频需支持播放器的范围读取。Sharp 负责现有图片和 GIF；MP4 需另选解码方案。抽帧不可用时仍应交付可播放、可下载的原件。

## 7. 一次交付的验收清单

- [ ] 七个 ID 各有请求与响应样本。覆盖原生与兼容网关差异，分别记录模拟测试与真实服务验证，不凭一次成功出图宣称完全接入。
- [ ] 用未内置的图片 ID、视频 ID 各完成一次配置、生成和恢复。新增档位、调整时长、关闭某项能力后，设置、Schema、校验和实际请求一致，不改源码。
- [ ] 升级旧连接时保留地址、密钥绑定、模型 ID、顺序、已有能力、预设、选择和 ComfyUI 工作流。刷新模型列表不覆盖手工设置。旧任务仍可查看和引用。
- [ ] 验证省略、显式覆盖、关选择器、用户无默认值、合法零值和布尔值。覆盖只影响一次调用；切换模型后无参数泄漏。普通请求加载技能后只调用一次生成工具。
- [ ] 验证透明图、遮罩、标注、GIF 时序与限制、SVG、放大、图层、原件尺寸和下载。验证视频首帧与参考图区别、首尾循环、关键帧、音色及不合法组合在提交前被拒绝。
- [ ] 验证中断恢复不重复计费、过期链接、失败、取消、审核未通过、部分成功、无封面、纯文本模型、抽帧、历史会话和跨会话隔离。
- [ ] 对照当前 DSH 官方模型设置页检查明暗主题、窄屏、键盘操作和保存取消行为。检查桌面与手机的预览、播放、下载。更新说明与构建产物，运行全量回归。

代码导航见 [项目索引](INDEX.md)。重点检查 [配置与选择](host/config.mjs)、[技能与工具](host/tools.mjs)、[请求适配](providers/generate.mjs)、[产物收集](providers/outputs.mjs)、[任务恢复](host/tasks.mjs)、[媒体路由](host/api.mjs)、[设置页](client/plugin.js) 和 [工具结果](client/tool-views.js)。

## 8. 本地验收与待实测项

- [图片协议样本](providers/images.test.mjs)和[视频协议样本](providers/video.test.mjs)覆盖本次七个 ID。Gemini 软遮罩用草图和文字指引，二值遮罩单独传入。拆层请求使用 PNG、自动背景与明确的图层指令，实际返回多少层仍取决于服务商。
- [配置测试](host/config.test.mjs)和[工具测试](host/tools.test.mjs)已在桌面宿主 SDK 下运行。自定义型号可调整到 1440p、30 秒，模拟请求验证了隐藏选择器后的覆盖、零值、静音、独立的固定帧和参考图。恢复测试检查了只查询、不重复提交和会话隔离。
- [媒体测试](host/media.test.mjs)用本地生成的带音轨 MP4 检查原件字节、封面和带时间戳抽帧；SVG 用 Sharp 栅格化，无法安全预览时只保留下载。循环检查取首尾相邻帧，不代表已检查完整播放。
- [客户端测试](client/index.test.mjs)覆盖预设、草稿、选择器和媒体查看。七个真实服务、各家网关差异、明暗主题、320px 宽度以及手机播放和下载仍需实际确认。上面的验收清单只在整项都有证据时勾选。
