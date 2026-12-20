# 整车产品工作台 VPW

> 面向整车与无人车产品工作的本地桌面工具：集车型参数治理、多车对比、智能填报、公告法规归档与正向概念设计、动力/续航/转向仿真于一体，数据全程留存本机。

VPW 是一款基于 **Tauri 2 + React 19** 的桌面应用，既收敛了车辆工程与投标场景中的 Excel 参数表治理流程，也提供面向产品经理的正向概念设计与性能推演工具，数据落在本机，不依赖云端。

## 功能特性

| 分组 | 模块 | 说明 |
|---|---|---|
| **参数与资产** | **车型资产** | 车型资产库的筛选、分组、标签与生命周期治理；受控属性分层，身份键唯一，更新永不静默覆盖 |
| 参数与资产 | **参数对比** | 支持多款车型横向对比，以及同一车型不同版本/Excel 间的参数变更核查 |
| 参数与资产 | **智能填报** | 招标参数表与车上云模板自动匹配，一键批量填报与导出 |
| 参数与资产 | **数据体检** | 参数缺失、一致性与枚举规范检查，支持逐项人工精校修复 |
| **合规资料** | **公告中心** | 工信部公告记录归档、按车型/公告号分组与资产参数比对 |
| 合规资料 | **法规标准** | 国标、行标与政策条目的收录、检索、官网核验与知识卡 |
| **设计与仿真** | **整车设计** | 2D/3D 参数化概念设计，联动推演尺寸、感知盲区与货箱装载 |
| 设计与仿真 | **动力制动** | 驱动爬坡外特性、L4 制动安全距离、二维可行域与反向选型 |
| 设计与仿真 | **电池续航** | 多工况续航估算、低压功耗核算与反向电量选型 |
| 设计与仿真 | **转弯半径** | 阿克曼/四轮转向运动学画板、掉头/直角弯场景与 GB 1589 校核 |
| **配置与扩展** | **字段与规则** | 枚举词表、核心字段与必填基准、导出格式及标签分组管理 |
| 配置与扩展 | **手机查看（只读）** | 本机只读 HTTP 服务，经隧道在手机浏览器查看资产 |

## 技术栈

- **界面**：React 19 · TypeScript 5.9 · Ant Design v6 · Tailwind CSS 3
- **3D / 可视化**：Three.js · @react-three/fiber · @react-three/drei
- **状态管理**：Zustand
- **构建**：Vite 7
- **桌面外壳**：Tauri 2（Rust 后端）
- **表格解析**：SheetJS (xlsx)
- **测试**：Vitest + Testing Library (jsdom)

## 快速开始

环境要求：**Node.js 20+**、**Rust 工具链**（桌面端构建）、macOS / Windows。

```bash
# 安装依赖
npm install

# 启动浏览器开发模式（Vite）
npm run dev

# 启动桌面应用（Tauri）
npm run tauri dev

# 生产构建
npm run build
```

## 开发命令

```bash
npm run lint       # ESLint
npm run typecheck  # TypeScript 类型检查
npm run test       # Vitest 单元测试
npm run build      # tsc -b + vite build
```

> 提示：dev 模式下页面切换会因 Vite 未优化而明显偏慢，性能测量请使用生产构建（`npm run preview`）。

## 目录结构

```
src/
├─ components/   功能模块（ParameterWorkbench / SmartFiller / DiffViewer / ...）
├─ store/        全局状态（Zustand）
├─ workers/      Web Worker（Excel 解析等重计算）
├─ utils/        纯函数工具（优先把逻辑放这里，便于测试）
└─ assets/       打包进应用的默认资源
src-tauri/       Rust 后端、Tauri 配置与权限
docs/            PRD、用户手册、架构决策（ADR）与设计方案
scripts/         开发与验证脚本
```

## 文档

- [CONTEXT.md](CONTEXT.md) —— 领域术语词汇表（资产 / 受控属性 / 身份键 / 公告记录 …）
- [docs/PRD.md](docs/PRD.md) —— 产品需求文档
- [docs/User_Manual.md](docs/User_Manual.md) —— 用户手册
- [docs/adr/](docs/adr/) —— 架构决策记录（ADR）
- [docs/plans/](docs/plans/) —— 设计方案与实施记录
- [AGENTS.md](AGENTS.md) —— 面向 AI coding agent 的项目入口与约定

## 说明

仓库内的示例数据均为脱敏演示数据，不含任何真实客户或企业信息。

## 许可

本项目尚未声明开源许可证（UNLICENSED）。如需在许可条款下使用，请联系仓库作者。
