---
title: Vision Studio
subtitle: 用户手册
edition: 第 1.0 版 · 2026 年 12 月
lang: zh-CN
figure: 图
contents: 目录
file: Vision_Studio_User_Manual_ZH-CN.pdf
description: 为相机测试平台创建项目配置和测试台配置，并在测试台上运行。
---

# 关于本手册

Vision Studio 是相机测试平台的配置编辑器。使用它可以创建两类文件：

* **项目配置**（project configuration）：描述一个相机项目，包括模式、相机型号、硬件、帧信息、故障注入和 I2C 监控；
* **测试台配置**（tester configuration）：描述某个项目所用的测试台，包括测试台使用的模式、相机型号、通道和虚拟通道，格式为 Camera Test Platform（CTP）格式。

测试台配置完成后，Vision Studio 会将其发送到视觉后端，并切换到 **运行模式**（Run mode），在该模式下可以控制和观察正在运行的测试台。

本手册面向创建和运行这些配置的测试工程师。按钮、菜单和字段的名称以 **粗体** 显示，与软件中的显示完全一致。软件界面为英文，因此本手册各语言版本中的界面名称均保持英文。

# 安装与启动

## 桌面模式和网页模式

Vision Studio 是同一个程序，可以以两种方式运行：

* **桌面模式**（desktop）：编辑器在独立窗口中打开。
* **网页模式**（web）：程序向网页浏览器提供编辑器（默认地址 `http://127.0.0.1:8080/`）并自动打开浏览器。托盘图标提供 **Open Vision Studio in browser** 和 **Quit**。

运行模式、文件夹和网络设置来自程序旁边的 INI 文件（Windows 上为 `VisionStudio.ini`，Linux 上为 `vision-studio.ini`）。命令行选项优先于 INI 文件：`--mode web|desktop`、`--port N`、`--host H`、`--no-browser` 和 `--config <path>`。

## INI 文件

| 节和键 | 含义 |
| --- | --- |
| `[app] mode` | `desktop` 或 `web` |
| `[app] ui_config` | 保存 **Settings** 下拉列表的文件（可以位于网络共享上） |
| `[app] project_dir` | 保存项目配置的文件夹 |
| `[app] tester_dir` | 保存测试台配置的文件夹 |
| `[app] bitfile_dir` | 作为 **Bit File** 提供的 FPGA 位文件（`*.lvbitx`） |
| `[app] datalogger_dir` | 作为 **Datalogger Configuration** 提供的数据记录器文件（`*.json`） |
| `[app] i2c_dir` | 作为 **I2C Commands File** 提供的 I2C 命令文件（`*.txt`） |
| `[app] manual_dir` | **Help › User manual** 使用的用户手册 PDF（默认 `manual`） |
| `[desktop] width`、`height`、`maximized` | 桌面模式下的窗口大小 |
| `[web] host`、`port`、`open_browser` | 网页模式地址。`host = 0.0.0.0` 允许其他电脑连接 |
| `[nats] url` | 视觉后端的 NATS 服务器，例如 `nats://127.0.0.1:4222` |
| `[nats] timeout_ms` | **Start** 等待后端回复的时间 |
| `[nats] monitor_url` | 程序打开时查询的 NATS 服务器监控页面。没有应答时程序停留在加载界面，服务器运行后会自动打开。服务器必须启用监控（`nats-server -m 8222`）。默认 `http://<服务器>:8222/varz`；留空 = 不检查，适用于只编辑配置的电脑 |
| `[Topic Name] topic` | 每个 NATS 主题的第一个词（默认 `vision`）：设置 `topic = xyz` 后，命令发送到 `xyz.channel.connect`、`xyz.loadTesterConfig` 等 |
| `[image] shared_memory` | 实时图像的共享内存（默认 `Local\SharedImageMemory`） |

默认情况下，所有文件夹都位于程序文件夹内，因此便携文件夹可以放在任意位置：对于 `C:\AutomationTools\VisionStudio-portable\VisionStudio.exe`，配置位于 `C:\AutomationTools\VisionStudio-portable\configurations\project_configuration`、`…\tester_configuration` 和 `…\i2c_configuration`，位文件位于 `C:\AutomationTools\VisionStudio-portable\configurations\fpga_bitfile`，数据记录器文件位于 `…\datalogger_configuration`。

路径相对于 INI 文件所在的文件夹。如果某个值无效，Vision Studio 会在对话框中列出被忽略的行，并对这些行使用默认值。

> **注意：** 只有运行 Vision Studio 的电脑才能保存文件。同事在网页模式下通过网络打开编辑器时可以查看配置，而他们点击 **Save** 会下载文件。

# 启动画面

Vision Studio 启动时不打开任何文件。启动画面提供：

* 用于项目配置的 **New Project** 和 **Open Project…**；
* 用于测试台配置的 **New Tester** 和 **Open Tester…**；
* 项目文件夹和测试台文件夹中最近的文件（单击即可打开）。

![启动画面](images/01_start_screen.png)

**File › Close** 返回启动画面。在打开配置之前，**Save**、**Validate** 和 **Undo** 保持禁用。

# 主窗口

![打开项目配置后的主窗口](images/02_main_window.png)

窗口分为六个区域：

1. 顶部的 **工具栏**：**File** 菜单、**Save**、**Undo** / **Redo** 和 **Start**。右侧是当前配置的文件名、主题切换按钮、**Details** 按钮和 **Help** 按钮（**User manual**：本手册的五种语言版本，在网页浏览器中打开；**Info**：应用程序版本、前端和后端构建版本以及支持的后端平台；**Support**：您团队的支持表单）。
2. 左侧的 **配置树**。配置的每个部分都是一个节点。树下方的 **Build guide** 显示尚缺少的内容。
3. 中间的 **编辑器**。显示所选节点的输入项。上方的路径导航显示节点所在的位置。
4. 右侧的 **详细信息窗格**（**F1**）。解释所选节点和当前输入项：含义、类型、允许值、示例以及在保存的 JSON 文件中的键名。
5. 底部面板，包含 **Problems**、**JSON Preview** 选项卡，测试台配置还有 **Backend** 选项卡。
6. 底部的 **状态栏**：保存文件夹、错误和警告的数量以及运行状态。

## 表格转换为项目

**文件 › Convert Sheet to Project…** 将架构师的 **Camera Config Sheet** 转换为新项目。

- **Excel file (.xlsx)**：拖入或选择文件（Google Sheets：文件 › 下载 › Microsoft Excel）。
- **Google Sheets link**：粘贴链接并按 **Convert**。使用 Config Manager 的服务账号读取表格（将表格以查看者身份共享给其邮箱）；以“知道链接的任何人均可查看”方式共享的表格无需此设置。需要程序本身（桌面版，或在其 PC 上的 Web 模式）。

报告列出读取到的相机型号和行数、**错误**（按标签页和单元格，例如 Camera 标签页中不存在的相机型号、无效的十六进制值、在 Frame Outputs 中找不到输出的 Embedded Lines 行）和**警告**。没有错误时，**Open as new project** 会在编辑器中以未保存状态打开，文件名为 `<项目>_v<版本>.json`，并像其他项目一样进行校验。

与规范（schema 1.0.0）的差异，以便在此处直接打开：Reaction Analysis 规则放在相机的 Fault Injection › Reaction Analysis 下，Frame Analysis Worker 保存为 `FM Worker`，PassthroughMode 板卡保存在 `passthroughMode` 下。

## Config Manager（共享配置库）

**文件 › Config Manager…** 将带版本的配置保存在 Google Drive 上的一个共享库中，使所有站点使用相同、受控的配置。
该库是共享云端硬盘（Shared drive）中的一个文件夹：
`<Project Code> / <Project Name> / <Host Name> / <Version> / <Description>` 中存放项目、测试仪、I2C 和（可选）FPGA 比特文件，
以及 `Readme.txt` 和 `manifest.json`。

| 角色 | 底部密码 | 权限 |
| --- | --- | --- |
| User | 无 | 浏览、阅读 Readme、导入 |
| Super user | Super user 密码 | + 上传 |
| Admin | Admin 密码 | + 删除、修改密码 |

- **Import**：在树中展开到某个版本，阅读其 Readme，按 **Import**。文件复制到 INI 中设置的文件夹（`[app] project_dir`、`tester_dir`、`i2c_dir`、`bitfile_dir`）——导入前文件表会显示每个文件的类型和目标文件夹；已存在的文件会列出，确认后才替换。
- **Upload**：填写 Project Code、Project Name、Host Name、Description 和 Version（`1.0.0`；**Next** 给出下一个可用版本），至少选择一个项目、测试仪和 I2C 文件（**Add file** 添加更多；FPGA 比特文件可选），填写 Readme 并按 **Upload**。已存在的版本不能覆盖。中途失败时不会保留任何内容。
- **Delete**（Admin）将所选项移到 Drive 回收站（30 天内可恢复）。
- **Passwords**：首次由任何人设置 Admin 和 Super user 密码；之后只有 Admin 可以修改。密码以加盐哈希保存在库的 `Users` 文件夹中，所有站点共用。
- 每次上传都会在库中的 Google 表格 **Configuration Index** 中添加一行（供 Looker Studio 使用）；删除时移除该行。

设置（每台测试台 PC 一次）：一个启用了 Drive API 的 Google Cloud 服务账号，以 Content manager 身份加入共享云端硬盘；其 JSON 密钥放在程序旁边；在 INI 中：

```ini
[config_manager]
credentials    = service-account.json
root_folder_id = <库文件夹链接中的 ID …/folders/<ID>>
```

密码锁保护按钮；谁能访问该库由谁持有密钥文件决定。Config Manager 在运行程序的 PC 上使用（Web 模式下也是）。

## 品牌：名称和图标

程序旁的 `branding.ini`（或 `--branding <路径>`）设置应用程序名称、标题栏第二行和徽标。修改后请重启程序。

```ini
[branding]
name     = ACME Camera Lab
subtitle = Bench Setup
icon     = branding/logo.png
```

| 键 | 含义 |
| --- | --- |
| `name` | 窗口标题、标题栏、开始页、浏览器标签、托盘图标和消息（默认 *Vision Studio*） |
| `subtitle` | 标题栏第二行；留空则不显示（默认 *Camera Configuration Editor*） |
| `icon` | 徽标文件：`.png`、`.ico`、`.svg`、`.jpg`、`.gif` 或 `.webp`，最大 2 MB，相对于 `branding.ini`。窗口、任务栏和托盘图标需要 `.png` 或 `.ico`；其他格式只在应用内显示。留空：使用内置图标 |

`VisionStudio.exe` 本身的图标（资源管理器中显示）属于程序本身，不会改变。

## 使用配置树

只能通过节点菜单添加、复制和删除节点。在节点上 **右键单击** 可打开菜单；当配置树获得键盘焦点时，也可以按 **Shift+F10**、菜单键或 **Insert**。菜单只提供在该位置允许的操作。

![相机型号的节点菜单](images/03_context_menu.png)

* 使用方向键在树中移动，**→** 和 **←** 展开和折叠节点。
* 空节点会显示一行提示，列出其菜单可以添加的内容。
* 已存在的条目显示为 *already present*，不能重复添加。

## 撤销、主题和 JSON 预览

* **Undo**（**Ctrl+Z**）和 **Redo**（**Ctrl+Y**）适用于所有更改。在同一字段中连续输入算作一步。
* 太阳和月亮按钮在浅色主题和深色主题之间切换。
* 底部面板中的 **JSON Preview** 显示所选节点或整个文件的 JSON，与 **Save** 写入的内容完全一致。

# 创建项目配置

在启动画面上选择 **New Project**，或选择 **File › New › Project**。新项目只包含项目信息。

1. **项目信息。** 填写 **Project Name**、**Version**（格式 `V.x.y.z`，例如 `V.1.0.0`）、**Author**、**Email Address** 和 **Date**。
2. **项目模式。** 右键单击项目并选择 **Add Project Modes**。然后右键单击 **Project Modes**，添加 **CaptureMode** 和/或 **PassthroughMode**。每个模式都有一个 **Features** 列表，例如 *DataLogger*、*FaultInjection* 或 *EMCfeature*。
3. **相机型号。** 右键单击项目并选择 **Add Camera Models**，然后选择 **Add Camera Model**。填写其参数：型号、图像传感器、数据包格式、串行器 IC 和工作电压。
4. **硬件和帧信息。** 每个新的相机型号已自动包含 **Hardware** 和 **Frame Information** 节点。
5. **可选：** 为相机型号添加 **Fault Injection** 和 **I2C Monitoring**。
6. 按 **F5** 验证，按 **Ctrl+S** 保存。

![模式及其功能](images/04_mode_features.png)

## EMC 参数

相机型号的五个 EMC 参数（**Imager I2C Address**、**EEPROM Length**、**EEPROM Address(es)**、**Hash Register Address** 和 **Hash Length (bytes)**）仅在某个项目模式启用 **EMCfeature** 时使用。未启用时，该部分显示为灰色，其值保留在文件中但不进行检查。

## 硬件

右键单击 **Hardware**，为每个模式添加一块板卡：

* **Capture Hardware**（CaptureMode）包含制造商、板卡型号和一个 **解串器**（deserializer）IC。
* **Passthrough Hardware**（PassthroughMode）需要一个 **解串器** 和一个 **串行器**（serializer）IC。其 **GPIO Routing** 表用于连接两者之间的 GPIO 线；**Auto 1:1** 可自动填写该表。

![带 GPIO 路由的直通硬件](images/05_passthrough_hardware.png)

制造商会缩小型号列表的范围，型号会缩小 IC 列表的范围。

## 帧信息

**Frame Information** 包含相机的虚拟通道。右键单击它并选择 **Add Virtual Channel**。为每个虚拟通道输入通道号、名称和帧率限制，并填写其表格：

* **Frame Outputs：** 每个输出一行，包含 **Data ID**、**Format**、**Width** 和 **Height**。
* **Embedded Lines：** 可选的元数据行，例如帧头。
* **Line 0 Fields：** 第 0 行中的字段，包含偏移量和长度。

![包含帧输出和嵌入行的虚拟通道](images/06_virtual_channel.png)

## 故障注入

**Fault Injection** 为每个项目模式提供一个子节点。

**Reaction Analysis**（CaptureMode）包含规则。右键单击它即可添加规则。每条规则包括名称、描述、一个 **Trigger**（触发条件）和一个 **Expectation**（预期结果）：

* **Trigger：** 源工作单元（**I2C Worker**、**FM Worker** 或 **GPIO Worker**）、参数名称、运算符（**Equal to**、**Less than**、**Greater than**）、比较值以及触发数据（每行一个 I2C 事务）。
* **Expectation：** 源工作单元、参数名称、运算符、比较值以及以毫秒为单位的超时时间。

![反应分析规则](images/07_reaction_rule.png)

I2C 值的写法为从机地址、寄存器地址和数据，例如 8 位寄存器写作 `0x90,0x2E,0x0E`，16 位寄存器写作 `0x6C,0x4D,0x25,0x0A`。其他写法会产生警告。

**Passthrough Faults**（PassthroughMode）包含 **Embedded Line Injection** 和 **I2C Injection** 故障。选择一行后，可在表格旁边的抽屉面板中编辑其余设置。

![直通故障](images/08_passthrough_faults.png)

没有故障的相机型号会以空的 `"faultInjection": {}` 保存。

## I2C 监控

**I2C Monitoring** 描述测试期间测试台读取和检查哪些寄存器。其表格为 **Register Monitor**、**Error Counters** 和 **Temperature Monitor**。每个寄存器监控项包含从机地址、寄存器、掩码、预期值、**Link**（**Link A**、**Link B** 或 **None**）和位模式。

![I2C 监控](images/09_i2c_monitoring.png)

## 复制

**Duplicate**（**Ctrl+D**）会复制相机型号或虚拟通道及其全部子节点。

# 验证与问题面板

每次更改都会立即检查，但 Vision Studio 只在消息有用时才显示：

* 编辑过某个字段或离开该字段后，才会显示其错误。
* **Validate**（**F5**）、**Save** 以及打开文件时会显示所有剩余问题。
* 状态栏始终显示错误和警告的实际数量。

![字段处和问题面板中的错误](images/10_validation_problems.png)

问题会显示在输入项旁边、在配置树中以红色标出，并列在 **Problems** 面板中。单击问题可跳转到对应的字段或表格单元格。**Details** 窗格会说明预期格式并给出修改建议。

**错误**（红色）必须修复。**警告**（琥珀色）表示允许但不常见的值，例如不在 Settings 列表中的值。

# 保存和打开

**Save**（**Ctrl+S**）从不询问文件名。它会将 `<Project Name>_v<version>.json` 写入项目文件夹。项目 `sample`、版本 `V.1.0.0` 将保存为 `sample_v1.0.0.json`。

* 再次保存会直接覆盖当前打开的文件，不会询问。
* 如果更改了名称或版本，下次保存会写入一个 **新** 文件并保留旧文件。在此之前，工具栏中的文件名显示为 `旧 → 新`。
* 如果文件夹中已存在另一个同名文件，Vision Studio 会在覆盖前询问。
* **File › Open** 按时间从新到旧列出文件夹中的配置，并提供筛选框。**Browse…** 可打开任意其他位置的文件。
* 也可以将 `.json` 文件拖到窗口上来打开。
* 未保存的工作会保留为恢复草稿。下次启动时，Vision Studio 会提示恢复。

# 设置

**File › Settings…**（**Ctrl+,**）管理编辑器下拉列表背后的列表：

| 部分 | 用于 |
| --- | --- |
| Mode features | Project Modes › Features |
| Imagers | Camera Model › Imager |
| Camera serializers | Camera Model › Serializer IC |
| Hardware | Capture 和 Passthrough Hardware：制造商、型号、串行器和解串器 IC |
| Image formats | Camera Model › Packet Format 和 Frame Outputs › Format |
| Data types | Frame Outputs › Data ID |
| Device modes | 测试台相机型号 › Device Mode |
| FPGA board defaults | 测试台相机型号 › FPGA Board Defaults |
| Debayer configurations | 测试台虚拟通道 › Debayer Configuration |

按 **Apply** 后更改生效。每个下拉列表的末尾都有 **Edit list in Settings…**，可打开对应的部分。如果重命名了当前配置正在使用的值，Vision Studio 会提示一步更新所有引用。

## FPGA 板卡默认值

每块板卡一个条目：**Board Name**、SI 和 SO 参考时钟频率（Hz）、DMA 上的帧数、帧同步窗口、帧同步容差（µs）、LLP FIFO 深度，以及 **Routing Signals**（源 → 目标，例如 `PXI_Trig1 → Start_Trig`）。

![设置：FPGA 板卡默认值](images/11_settings_fpga.png)

## 去马赛克配置

每个配置包括名称、图像宽度和高度、一个 **Input Format** 和一个 **Output Format**（图像格式、格式参数、数据大小、每通道位深、大端序）、转换参数、首选设备和备选设备（GPU 或 CPU）以及图像类型。

![设置：去马赛克配置](images/12_settings_debayer.png)

这些列表保存在 `ui_config.json` 中。**Export** 和 **Import** 可在不同安装之间复制列表，**Reset to defaults** 可恢复出厂列表。在网页模式下，只有运行 Vision Studio 的电脑可以修改列表；其他电脑只能查看。

# 创建测试台配置

1. 在启动画面上选择 **New Tester**，或选择 **File › New › Tester**。Vision Studio 首先询问该测试台对应的 **项目配置**。从列表中选择后按 **Create tester**。

   ![为新测试台选择项目](images/13_new_tester_pick_project.png)

2. 填写测试台节点：**Application Name**、**Version**、**Author**、**Email Address** 和 **Date**。
3. 右键单击测试台节点并选择 **Add Mode**。列表中提供项目的模式，每个模式只能添加一次。只有在项目启用 EMC 功能时才会显示 **Multiple Display**（仅限 CaptureMode）；它保存为 `multiple_display`（未打开时为 false）。打开后，后端会在自己的窗口中显示图像：在 Run 模式下选择虚拟通道时不会发送 Show Image / Refresh Image，Image Display 也不显示实时图像。
4. 右键单击模式并选择 **Add Camera Model**。选择项目中的相机型号，并填写测试台信息：**Device Manufacturer**、**Device Model**、**Device Resource**（例如 `PXI1Slot2`）、**Bit File**、**Datalogger Configuration** 和 **FPGA Board Defaults**。**Device Mode** 由位文件名决定。

   ![测试台相机型号](images/14_tester_camera.png)

5. 右键单击相机型号并选择 **Add Channel**。在 PassthroughMode 中该菜单项为 **Add Channel Pair**：一个输入通道（SI）以及其数据被转发到的输出通道（SO）。每个通道都自带一个 **I2C Worker**。

   ![PassthroughMode 中的通道对](images/15_tester_channel_pair.png)

6. 右键单击通道并选择 **Add Virtual Channel**。每个虚拟通道都自带一个 **Frame Analysis Worker**。
7. 按 **F5** 验证，按 **Ctrl+S** 保存。文件名为 `<Application Name>_v<version>.json`，写入测试台文件夹。

## 复制通道

对通道执行 **Duplicate**（**Ctrl+D**）会创建一个副本，其值、I2C 工作单元和虚拟通道均相同。副本会获得下一个空闲通道（SI0 → SI1 → SI2 …）和带编号的名称（CH0 → CH0 (1) → CH0 (2) …）。在 PassthroughMode 中，输出也会获得下一个空闲的 SO 通道。当所有通道都已占用时，Vision Studio 会显示消息并拒绝复制。

![复制通道](images/16_channel_menu_duplicate.png)

## I2C 工作单元

**I2C Worker Mode** 可以是 **Monitoring** 或 **Monitoring & Checking**。选择 **Monitoring & Checking** 时，编辑器会显示 **I2C Checking Config**：工作单元要检查的 **Register Monitor**、**Error Counters** 和 **Temperature Monitor**。它们最初是项目相机型号 I2C Monitoring 的副本，可以在这里针对本测试台进行编辑：第一次编辑会生成测试台自己的副本，并保存在测试台文件中。项目永远不会被更改。**Reset to project** 会恢复为项目的 I2C Monitoring。

![选择 Monitoring & Checking 的 I2C 工作单元](images/17_i2c_worker_checking.png)

## 虚拟通道

测试台虚拟通道选择项目相机型号的一个虚拟通道，以及 Settings 中的一个 **Debayer Configuration**。

![测试台虚拟通道](images/18_tester_vc.png)

## 保存时添加的内容

测试台文件是自包含的。保存时，Vision Studio 还会写入已在其他位置定义的值：来自项目的硬件、图像传感器和帧信息；来自 Settings 的 FPGA 板卡默认值和去马赛克配置；以及位文件、数据记录器文件和 I2C 文件的完整路径。对于打开的文件中 Vision Studio 不编辑的键，会原样写回。

# 启动测试运行

**Start** 位于工具栏中，只有在打开测试台配置时才可用。**Validate**（**F5**）和 **Camera Flashing…** 在 **File** 菜单中。

按下 **Start** 后，Vision Studio 会：

1. 等待测试台的项目和测试台文件夹加载完成；
2. 如果无法读取项目或配置中存在错误，则拒绝启动（此时不发送任何内容）；
3. 以 NATS 请求的形式，将完整的测试台配置发送到后端，主题（subject）为 `vision.loadTesterConfig`。负载与 Save 写入的 JSON 完全相同。

回复显示在底部面板的 **Backend** 选项卡中（包括时间、主题和往返时间），并以简短通知的形式显示。

![Start 之后后端的回复](images/19_started_backend_tab.png)

* 如果 JSON 回复包含 `"status": "error"`、`"failed"` 或 `"nok"`，或包含 `"ok": false` 或 `"success": false`，表示后端拒绝。界面会显示其 `message`，编辑器保持编辑模式。
* 其他任何回复都表示运行已启动。**Start** 变为 **Stop**，状态栏显示 **Running**。
* 如果没有后端应答（无响应方、超时或服务器不可达），Vision Studio 会给出提示，**Start** 仍然可用。

**Stop** 会向后端发送 `vision.stop`，内容为空 `{}`（回复
`{"status":200,"data":{"status":"stopped"}}`），然后结束运行。如果后端没有确认，Vision Studio 中的运行仍会结束，Backend 选项卡会给出说明。打开另一个配置也会结束运行（不向后端发送消息）。

**关闭 Vision Studio** 时（关闭窗口，或在网页模式下点击托盘中的 **Quit**）会发送 `vision.close` `{}`，后端也会随之关闭。Vision Studio 最多等待 3 秒回复。

**后端状态。** 状态栏显示后端的状态。Vision Studio 在启动时、发送 **Start** 20 秒后以及每 5 分钟通过 `vision.healthCheck`（内容 `{}`）询问一次；点击该项可立即询问。回复 `{"application_active":…,"timestamp":…,"healthy":…}` 的显示如下：

| 状态栏 | 含义 |
| --- | --- |
| Backend healthy（绿色） | `application_active` 和 `healthy` 均为 true：后端正在运行，其 worker 已激活（FPGA 板已初始化） |
| Backend running · workers not active（琥珀色） | 后端正在运行，`healthy` 为 false |
| Backend: not running（红色） | `application_active` 为 false |
| Backend: no reply（红色） | NATS 服务器或后端没有应答 |

提示框显示这两个值以及后端的时间戳。Backend 选项卡列出手动检查和每次状态变化，而不是每次 5 分钟的检查。

# 运行模式

运行期间配置处于锁定状态：

* 测试台、模式和其他所有节点均显示为灰色。不能添加、复制、删除、撤销或编辑任何内容。节点菜单显示 *Locked while running*。

![运行模式下锁定的测试台节点](images/20_run_locked_root.png)

相机型号和通道会增加额外的页面。其中的命令以 NATS 请求的形式发送到视觉后端。**Backend** 选项卡列出每条命令及其请求和后端的回复。如果后端拒绝或没有应答，通知会说明原因，状态保持不变。

> **注意：** **Camera Model Name** 和 **Channel Name** 以 `cameraModel` 和 `channel` 的形式发送，并且是 NATS 主题的一部分。Camera Model Name 不能包含空格、点、`*` 或 `>`。

## 相机型号：Status

* **Connect All** 连接该相机型号的所有通道（`vision.channel.connect`）。回复中还包含每个通道的首帧时间。
* **Start Logging** / **Stop Logging**（`vision.logging.startStop`），记录期间还有 **Pause Logging** / **Resume Logging**（`vision.logging.pauseResume`）。
* **Start Continuous Monitoring** / **Stop Continuous Monitoring** 打开或关闭每个通道的 I2C 检查（`vision.channel.i2cCheck`，每个通道一个请求）。
* 状态标记显示连接、记录和监控状态。
* **Streaming status** 按板卡分组，每个通道显示为一个磁贴。每个虚拟通道占一行：帧率（大字显示，并附最近一分钟的趋势线）、帧数、尺寸、比特率和丢帧数。上方的摘要按状态统计通道数；磁贴的颜色和标签表示其状态：
  * **Streaming**（绿色）：最近两秒内收到了帧信息。
  * **Dropping frames**（琥珀色，▲）：丢帧计数在最近 10 秒内增加。磁贴上的 **Frame errors** 打开该相机型号的 Frame Analysis Worker 页面。
  * **No data**（灰色）：超过两秒没有帧信息；最后的数值保留并显示为灰色。磁贴上的 **Connect** 重新连接该通道。
  * **Not connected**：自 Start 以来没有任何帧信息。

  配置树中的通道以小圆点显示相同的状态。**Show image** 打开该通道的第一个虚拟通道，**Channel status** 打开其 Status 页面。**Table** 切换回原来的树形视图（板卡 › 通道 › VC › 数值）；所选视图会被记住。Vision Studio 监听 `vision.frameInfo.<Camera Model Name>.*`，每秒最多更新十次数值；标题旁的 **Live** 表示正在监听。

![带实时帧信息的相机型号 Status 页面](images/21_run_camera_status.png)

## 相机型号：Pulse

**Pulse** 页面（仅限 CaptureMode 的相机型号）用于设置相机型号中某个通道的脉冲生成：

* **Channel**、**Pulse Mode**、以 0.1 µs 为单位的 **T High** 和 **T Low**（10000 = 1 ms；字段旁显示以 µs 为单位的值）、**SerDes ID**、**GPIO** 以及 0–11 共十二个 **Output Enable** 方框。
* **Update** 发送该配置（`vision.set.pulse.configuration`）。状态标记显示后端是否认为该配置有效。
* **Start** 和 **Stop** 启动和停止脉冲（`vision.start.pulse`、`vision.stop.pulse`）。

![相机型号的 Pulse 页面](images/23_run_camera_pulse.png)

## 相机型号：Reaction FuSa

当项目的相机型号包含反应分析规则（**Fault Injection › Reaction Analysis**，CaptureMode）时，测试台的相机型号会出现 **Reaction FuSa** 节点，规则以 `reactionAnalysis` 保存在测试台文件中。规则在测试台中为只读：请在项目中编辑。没有项目文件时，使用测试台中保存的规则。

在 Run 模式下，该节点的 **Reaction FuSa** 页面可选择规则（**Reaction Rules (FuSa)**）和 **Channel**，显示规则（名称、描述、触发和期望），并通过 **Check FuSa** 进行检查：`vision.channel.fusaCheck` `{"reaction_analyzer_config":<规则>,"channelName":"CH0","cameraModel":"Renault"}`。回复 `{"fusa_time":22,"status":"passed","data":"DEBA","code":200}` 会填入 **Time taken for Reaction (FuSa Time ms)**、**Status**（数据以字节显示，例如 `0xDE, 0xBA`）以及 **Pass_Fail** 指示灯（绿色通过，红色失败）。每次检查都会列在 Backend 选项卡中。

## 相机型号：Fault Injection（PassthroughMode）

当项目的相机型号配置了 PassthroughMode 故障（**Fault Injection › Passthrough Faults**）时，
PassthroughMode 下的测试仪相机型号会出现 **Fault Injection** 节点，包含 **Embedded Line Injection**
和 **I2C Injection**。故障在测试仪中为只读（请在项目中编辑），不会保存到测试仪文件中。数值按测试台的
方式显示：地址、Data Identifier、Position 和 CRC Position 为十六进制；虚拟通道 `0xFF` 表示所有虚拟通道。

在 Run 模式下：

- **Embedded Line Injection**：选择一个故障并按 **Enable Fault**：
  `vision.faultInjection.setEmbeddedLineFault`
  `{"cameraModel":"SVS","fault":{<故障>},"enableFault":true}`。回复 `{}` 表示已启用。
- **I2C Injection**：勾选一个或多个故障（**Select all** 全选）；勾选的故障显示在下方，**Enable**
  将它们作为一个列表发送：`vision.faultInjection.setI2CFault`
  `{"cameraModel":"SVS","fault":[<故障>, …],"enableFault":true}`。
- **Disable** 以 `"enableFault":false` 再次发送已启用的故障。

每个请求及其回复都列在 Backend 选项卡中；被拒绝的请求不会改变状态，并显示后端的消息。

## 相机型号：Frame Analysis Worker

**Frame Analysis Worker** 选项卡显示后端帧分析 worker 发现的帧错误。**Fetch** 会查询该相机型号的每个通道（`vision.errorInfo.frameErrorMonitoring` `{"cameraModel":"sample","channel":"front","option":"500"}`，每个通道一个请求）。**Enable Auto Fetch?** 在显示该选项卡时每隔 **Interval (Sec)** 秒（默认 20）重复查询；**Clear** 清空页面。手动查询会列在 Backend 选项卡中。

错误以**磁贴**显示，每个通道一个：

* 顶部的标签：**No errors**（绿色）、**N errors**（红色，▲）、**Failed**（该通道的请求失败，并显示后端的消息）或 **Not fetched**。磁贴上方的摘要统计有错误和无错误的通道数。
* **按类型分组的错误**（冒号前的文字，例如 *CRC Error*），最常见的在前，显示出现次数和最后一次出现的时间（本机时间）。
* **Latest**：最新的五条记录（时间和 *Error: Message*）；**Show all N** 列出全部。

右上角的 **Table** 切换为所有通道合并的列表，最新的在前：**Timestamp**（本机时间）、**Error**（错误和消息，例如 *CRC Error: 26 ocurrencies in the last second*）和 **Channel**。**Tiles** 切换回来；所选视图会被记住。

虚拟通道的 **Frame Analysis Worker** 节点有相同的页面（位于其 Configuration 旁边），只针对其所属通道：一个磁贴。

## 通道：Status

* **Streaming status**（位于页面顶部）：该通道的磁贴，与相机型号 Status 页面上的相同。**Connect** 连接该通道。
* **First valid frame：** 通道的 **First Frame time (ms)**，由 **Connect** 和 **Connect All** 填入。
* **Camera power：** **State**（Enable 或 Disable）、**Execute** 以及后端的 **Response**。
* **Send file：** 从 I2C 文件夹中选择一个文本文件（显示完整路径），然后按 **Execute**。文件发送完成后 **Completed?** 指示灯亮起；**Response** 以十六进制和十进制显示后端的响应字节，例如 `0x2C (44)`。
* **Power measurements：** **Get Voltage** 和 **Get Current**。

![通道的 Status 页面](images/22_run_channel_status.png)

## 通道：I2C Transaction

在该通道上执行一次 I2C 读或写：**Slave Address**（十六进制）、**Mode**（8 Bit 或 16 Bit 寄存器地址）、**Operation**（Read 或 Write）、**Number of Bytes to Read**、**Input Data**（十六进制字节）和 **Execute**。后端的应答显示在 **Response** 中。

![通道的 I2C Transaction 页面](images/24_run_channel_i2c.png)

> **注意：** 通道命令使用以下 NATS 主题：`vision.channel.getFirstFrame`、`vision.channel.powerEnable` / `vision.channel.powerDisable`（取决于 **State**）、`vision.channel.sendI2CFile`（附带文件的完整路径）、`vision.channel.getVoltage`、`vision.channel.getCurrent` 和 `vision.channel.sendI2C`。I2C 应答以十六进制和十进制显示，例如 `0x37 (55)`。

## I2C 工作单元：测量日志

在运行模式下，通道的 **I2C Worker** 有以下页面：**Configuration**、**I2C Transactions**、**Register Monitoring**、**Error Count** 和 **Temperature**。它们显示后端在测量数据库中为该通道记录的内容：

* **Fetch Options**（**Latest 500**、**Latest 5000**、**Latest 10000** 或 **All**）、带 **Interval (Sec)** 的 **Enable Auto Fetch?** 以及 **Fetch**。每个页面在 `vision.measurements.query_measurements` 上发送查询，获取该通道（**Channel Name**）的记录，并按从新到旧显示。显示页面时自动获取。
* **I2C Transactions：** 时间戳、命令（从机地址和寄存器）、操作和从机输出。
* **Register Monitoring：** 时间戳、命令、从机输出、错误字符串和状态。失败的行以红色显示，表格上方一行会统计其数量。
* **Error Count：** 相同的列，另加计数值。
* **Temperature：** 每个传感器随时间变化的图表，最小和最大限值以虚线显示（悬停可查看数值），以及包含实际、最小和最大温度、错误和状态的表格。限值来自日志行，否则来自 **Description** 与传感器名称匹配的 **Temperature Monitor** 行。

![I2C 工作单元的 Temperature 页面](images/25_run_worker_temperature.png)

## 虚拟通道：Image Display

在运行模式下，**虚拟通道**有以下页面：**Configuration**、**Image Display**、**Embedded Line Info** 和 **Frame Analysis**。

* **Save Image** 将当前帧保存为位图，**Save Raw** 保存为原始数据（大端序，`.bin`）。两者都由后端保存在 **Save to** 指定的文件夹中，该文件夹位于后端 PC 上（默认 `C:\log`；Vision Studio 会记住上次使用的文件夹）。
* 在运行模式下选择虚拟通道时，Vision Studio 会将后端的图像显示切换到该通道。**Show Image** 可手动再次执行此操作。当通道的 **Streaming Mode** 为 **Single** 时，随即发送 **Refresh Image**，以显示新通道的画面。
* 勾选 **Live** 时，查看器显示后端的实时图像，每 33 毫秒从本 PC 上的共享内存重新绘制一次。宽度和高度取自测试器配置中的该虚拟通道。取消勾选 **Live** 可查看最近保存的图像。
* **Refresh Image** 显示最新一帧，但不保存。仅当通道的 **Streaming Mode** 为 **Single** 时可用；为 **Continuous** 时禁用。
* **Save Multiple** 按 **Format**（BMP、RAW 或 BMP + RAW）依次保存 **# of Images** 帧，遇到第一个错误即停止。
* 已保存的文件列在按钮下方。当 Vision Studio 能读取该文件时（同一台 PC 或通过共享文件夹），最后一张图像会显示在查看器中。
* 左侧工具：**缩放**（单击或鼠标滚轮；Shift 单击缩小）、**指针**（在图像下方一行显示像素位置和 RGB 值）、**平移**、**十字线**、**适应窗口** 和 **1:1**。

![虚拟通道的 Image Display 页面](images/26_run_vc_image.png)

**弹出图像。** 在 Run 模式下，右键单击虚拟通道并选择 **Pop out image**，即可在单独的窗口中显示其实时图像（具有相同的缩放、指针、平移和十字线工具）。在 Single 流模式下，该窗口有 **Refresh Image** 按钮；在 Continuous 模式下没有。请求通过主窗口发送，并列在 Backend 选项卡中。在主窗口中选择其他通道或虚拟通道会关闭该窗口；选择其相机型号或其所属通道则保持打开。Stop 也会关闭它。

## 虚拟通道：Embedded Line Info

* **Get EL Info** 读取当前帧的嵌入行。**Response** 显示收到的条目数。表格有两页：**EL Information**（名称、十六进制数据、计算值）和 **Bitwise Monitoring**（名称、十六进制、二进制、错误）。有错误的行以红色显示。原始值列在表格下方的 **EL Raw** 中。
* **Save to CSV** 将当前显示的页面保存为 CSV 文件。
* **Save Lines** 让后端从 **Position** 开始保存 **# of Lines** 条嵌入行，并在表格中显示其应答。

![虚拟通道的 Bitwise Monitoring 表格](images/27_run_vc_el.png)

## 虚拟通道：Frame Analysis

**Frame Analysis** 根据后端的测量日志绘制该虚拟通道的 **FPS**、**Frame Counter**、**Width** 和 **Height**：每项取最近 500 个值，页面显示期间每 30 秒获取一次（**Every 30 s**），也可点击 **Refresh** 获取。每个信号有各自的图表，共用一条时间轴。将鼠标悬停在图表上可读取该时刻的全部四个值。取消勾选某个信号可隐藏其图表。

![虚拟通道的 Frame Analysis 页面](images/28_run_vc_frames.png)

> **注意：** 虚拟通道命令使用以下 NATS 主题：`vision.channel.frameGrab`（Save Image、Save Raw、Save Multiple）、`vision.show.imageDisplay`, `vision.image.refresh`、`vision.image.getELInfo` 和 `vision.image.saveEL`。Frame Analysis 通过 `vision.measurements.query_measurements` 查询记录 `Frame_Measurement`。

# Open bench

按下 **Start** 后，工具栏可以在运行中测试台的三种视图之间切换：

* **Cockpit**：显示所选通道的相机墙，以及所选通道的侧边面板。
* **Classic**：*Run mode* 中介绍的配置树和运行页面。
* **Sequence**：测试序列运行器（见 *测试序列*）。

**Start** 始终打开 **Classic**。

## 选择通道

按下 **Start** 后首次选择 **Cockpit** 时，会打开 *Which cameras do you want to watch?*。可从任意相机型号中选择最多 4 个通道。预览显示布局：1 个通道占满屏幕，2 个并排，3 或 4 个使用 2 × 2 网格。**Show channels** 为每个相机型号发送 `vision.channel.selection` `{"cameraModel":"…","channels":[…]}`；发送前窗口中会列出这些请求。**Cancel** 保持原来的视图，不通知后端。**Remember for this tester** 会在下次预选相同的通道。随时可以在 Cockpit 中点击 **Show channels** 再次打开该窗口。

![为 Cockpit 选择通道](images/29_open_bench_picker.png)

> **注意：** 目前后端只写入一路实时图像。第一个通道实时显示；其他磁贴显示其帧信息和 **Show live here** 按钮，点击后实时图像切换到该通道（`vision.show.imageDisplay`）。

## Cockpit：相机墙

每个磁贴显示该通道的图像，下方是帧信息（状态、尺寸、比特率、丢帧），上方显示 fps。点击磁贴将其选中，侧边面板随即控制该通道：

* **Connect**、**Open viewer** 和 **All controls**（切换到 Classic，并打开该通道的 Status 页面）；
* **Camera power** 开/关，显示电压和电流，勾选后每 10 秒重新测量一次；
* **First valid frame** 及 **Measure**；
* **I2C**：Read 或 Write，填写从机地址、寄存器模式、字节数和数据（`vision.channel.sendI2C`），下方显示回复。

![带侧边面板的相机墙](images/30_open_bench_cockpit.png)

## 图像查看器

双击磁贴（或点击 **Open viewer**）可全尺寸查看该通道。左侧工具可缩放、平移、适应窗口并显示光标下的像素；**Thirds grid**、**Clipping** 和 **Focus peaking** 在图像上叠加辅助显示。右侧为直方图、*Live quality*（曝光、对比度、过曝和欠曝像素、清晰度、冻结帧检查），以及 **Save image** / **Save RAW**（`vision.channel.frameGrab`，保存到该通道 Image Display 页面中设置的文件夹）。**Camera wall** 返回相机墙。

![图像查看器](images/31_open_bench_viewer.png)

# 测试序列

测试序列是一组步骤，由 Vision Studio 在运行中的测试台上自动执行：上电、连接、测量、出流、I2C、嵌入行、故障注入、FuSa 检查、相机烧录、图像抓取和操作员确认。每个结果都按限值检查，运行结束时给出判定和结果文件。序列文件名为 `<sequenceId>_v<version>.sequence.json`，存放在序列文件夹（`[app] sequence_dir`）中；Config Manager 会像项目和测试台配置一样共享它们。

## 编写序列

在开始界面点击 **New Sequence**（或 **File › New › Sequence**），选择序列所用的测试台配置，编辑器会从其第一个通道的冒烟测试开始：上电、等待、电压和电流、连接、出流 5 秒、读取传感器 ID、图像确认、抓取图像，并以断电作为清理步骤。**Open Sequence…** 以及开始界面列出的文件可打开现有序列。

![序列编辑器](images/32_sequence_editor.png)

* 左侧 **Steps** 按顺序执行；**Cleanup – always runs** 中的步骤在最后执行，失败或 **Abort** 之后也会执行。拖动步骤或使用箭头（**Alt+↑/↓**）调整顺序。步骤上方的按钮可复制、删除或停用（**On**）该步骤。
* **Add** 在所选步骤之后添加新步骤。选择其类型：

![添加步骤](images/33_sequence_add_step.png)

| 步骤类型 | 作用 |
| --- | --- |
| Hardware control | 上电/断电、连接、测量电压和电流、第一个有效帧 |
| Frame analysis | 在一段时间内监听帧信息：fps、尺寸、比特率、丢帧 |
| I2C transaction | 一次 I2C 读或写；检查读到的字节 |
| Continuous monitoring | 启动或停止一个或全部通道的 I2C 监控，或检查其记录：该步骤期间的记录，或自启动以来的全部记录 |
| Logging | 启动、停止、暂停或恢复一个相机型号的日志记录 |
| Embedded line | 读取嵌入行中的一项，或保存若干行 |
| Fault injection | 打开或关闭一个 Passthrough 故障 |
| FuSa check | 执行项目中的一条反应分析规则 |
| Camera flashing | 依次执行 SerDes、Boot loader、擦除和固件 |
| Snap image / Show image | 保存 BMP / RAW，或实时显示一个虚拟通道 |
| Operator check | 由操作员用 Pass 或 Fail 回答的问题 |
| Wait | 等待若干毫秒 |

序列启动的日志记录和监控会在序列结束时停止，失败或 **Abort** 之后也是如此。如需保持开启，请将启动步骤的 **When the sequence ends** 设为 **Leave it on**。

* **What it does** 包含步骤的参数。相机型号、通道、故障和规则从测试台配置中选择（顶部的 **Check against tester**）。
* **Expected results**：为每个结果设置条件（**between**、**at least**、**at most**、**equals**）及其数值。没有条件的结果仍会被测量、显示和保存。
* **If it fails, and details**：**On failure**（继续或停止序列）、**Retries**、**Timeout (ms)**、**Requirement ID** 和 **Step ID**。
* **Settings**：序列 ID、标题、版本（同时决定文件名）、测试台配置，以及步骤失败时的默认处理。**Variables**：如 `cam` 和 `ch` 之类的名称，在步骤中写作 `${cam}`。

顶部的标记显示 **Ready to run** 或问题数量；问题列在步骤下方，点击可跳转到对应步骤。**Ctrl+Z** / **Ctrl+Y** 撤销和重做，**Ctrl+S** 保存到序列文件夹。

## 运行序列

打开测试台配置，按下 **Start** 并选择 **Sequence**。**Open…** 列出序列文件夹（**Browse…** 可选择其他文件）。文件会先与运行中的测试台配置核对：有问题的文件会列出问题，无法运行。**Edit** 在编辑器中打开序列，并按运行中的测试台配置检查；保存后会加载新版本。**New sequence for this tester** 从冒烟测试开始。

**Run** 开始运行。每个步骤显示其用时，并变为绿色（通过）、红色（失败）或灰色（跳过）。序列运行期间，视图切换和 **Stop** 会等待它结束：**Pause** 在下一步之前暂停，**Abort** 停止当前步骤（清理步骤仍会执行）。操作员确认会显示问题和该通道的实时图像；用 **Pass** 或 **Fail** 回答，也可按 **P** 和 **F** 键。超时未回答则跳过该步骤。

![运行中的操作员确认](images/34_sequence_prompt.png)

## 结果

运行结束后，顶部显示判定（**Passed**、**Failed**、步骤无法执行时为 **Error**，或 **Aborted**）及各项计数。点击步骤可查看其消息，以及每个测量值的限值和 **OK** / **NOK**。**Save result** 写出 `<sequenceId>_<yyyymmdd_hhmmss>_result.json`，包含每个步骤及其测量值、限值和时间。**Run again** 重新运行。

![运行结束：失败的步骤会说明原因](images/35_sequence_result.png)

> **注意：** 序列打开后未再关闭的故障，会在清理步骤之后自动关闭，并显示为额外的清理步骤 *Switch off fault …*。正在写入的固件绝不会被中断：Abort 会等待其完成。完整的文件格式见 `docs/sequences.md`。

# Camera Flashing

**File › Camera Flashing…** 打开烧录窗口。只有在测试运行期间（按下 **Start** 之后）且没有序列运行时才可用；序列也可以执行烧录（步骤类型 *Camera flashing*）。该窗口为模态窗口：关闭它（**×** 或 **Esc**）之前，无法使用后面的编辑器。

1. **SERDES Initialization。** *Select Camera Model (Board Name)* 列出当前测试台的相机型号；随后 *Select Input Channel* 列出该型号的通道。**Initialize SERDES** 发送 `vision.channel.connect` `{"cameraModels":"<型号>","channelNames":["<通道>"]}`。
2. **Boot Loader Configurations。** 选择引导加载程序脚本（**…**，仅限 `.txt`），然后按 **Flash Boot Loader**：`vision.channel.sendI2CFile` `{"cameraModel","channelName","filepath":"<完整路径>"}`，回复 `{"completed":true,"Response":[44]}`。
3. **Erase Flash memory。** 使用擦除脚本（`.txt`）和 **Erase Flash**，方式相同。
4. **Flash Firmware。** 选择固件（`.bin`），然后按 **Flash Firmware**：`vision.channel.flashFW` `{"cameraModel","channelName","filepath"}`。后端回复 *flashing started* 后，**Progress** 进度条按照 `vision.cameraflash.progress` 中的 `number_of_bytes_written` / `total_byte` 显示进度；`vision.cameraflash.complete`（`"completed?":true`）表示结束。`error_status` 中 `"status":true` 表示烧录失败。

每个按钮旁的圆形指示灯显示结果：黑色 = 未执行，琥珀色 = 进行中，绿色 = 完成，红色 = 失败或无回复。底部的消息区域列出每个步骤和回复；Backend 选项卡中有完整的请求和回复。

> **注意：** 路径会发送给后端，由后端打开文件，因此必须是后端 PC 上的路径。在网页模式下，浏览器无法提供文件路径：请输入完整路径。路径会被记住以便下次使用。在固件烧录过程中关闭窗口会先询问；后端会继续烧录。

# 键盘快捷键

在 macOS 上使用 **Cmd** 代替 **Ctrl**。

| 按键 | 操作 |
| --- | --- |
| Ctrl+N（在浏览器中：Alt+Ctrl+N） | 新建项目 |
| Ctrl+O | 打开项目或测试台配置 |
| Ctrl+S | 保存 |
| Ctrl+Z / Ctrl+Y | 撤销 / 重做 |
| F5 或 Ctrl+Enter | 验证 |
| 右键单击、Shift+F10 或 Insert | 节点菜单：添加、复制、删除 |
| Ctrl+D | 复制相机型号、虚拟通道或通道 |
| Del（配置树获得焦点时） | 删除节点 |
| ↑ ↓ ← → | 在配置树中移动 |
| F1 | 显示或隐藏详细信息窗格 |
| Ctrl+, | 设置 |

# 故障排除

| 现象 | 处理方法 |
| --- | --- |
| **Save** 下载了文件而不是写入文件 | 您正在另一台电脑上使用网页模式。请在运行 Vision Studio 的电脑上保存。 |
| 状态栏显示 *No folder access* | 页面背后没有运行 Vision Studio 程序。请启动程序并打开其地址。 |
| **Start** 不可用 | 请打开测试台配置。项目配置不支持 Start。 |
| 警告 *… the values saved in this file are used*（项目、FPGA 板默认值、去马赛克配置） | 测试器文件包含项目的值、FPGA 板默认值和去马赛克配置。如果本 PC 上缺少项目文件或其引用的 Settings 条目，Vision Studio 会发出警告并使用已保存的值；**Start** 仍可正常使用。添加该项目或 Settings 条目后即可再次编辑这些值。 |
| 按下 **Start** 后显示 *Nothing is listening* 或超时 | 视觉后端未运行，或 `[nats] url` 指向了错误的服务器。请检查 INI 文件。 |
| 位文件产生警告 | 该位文件是为其他采集卡或 IO 密度构建的。请选择匹配的文件。 |
| 下拉列表中的值显示为警告 | 该值不在 Settings 列表中。请在 **Settings** 中添加该值，或选择其他值。 |
| 启动时网页端口被占用 | 修改 INI 文件中的 `[web] port`，或关闭占用该端口的程序。 |
| **Streaming status** 一直为空 | 请先按 **Connect All**。如果没有显示 **Live**，请检查 `[nats] url`，并确认 Camera Model Name 不含空格或点。 |
