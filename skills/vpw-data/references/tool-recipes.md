# VPW MCP 工具参数配方与启动示例

## 1. 常见工具调用示例

### 按受控属性横切找车
```json
{
  "tool": "vpw_search_vehicles",
  "arguments": {
    "vehicleFamilies": ["大面"],
    "capacityMin": 80,
    "capacityMax": 120,
    "onlyKeyVehicles": false,
    "sortBy": "capacity",
    "limit": 20
  }
}
```

### 查单台车的关键总成参数
```json
{
  "tool": "vpw_get_vehicle_params",
  "arguments": {
    "vehicle": "V8E-25款-宁德89kWh-厢货.json",
    "groups": ["基本", "动力与电池", "尺寸"],
    "onlyFilled": true
  }
}
```

### 投标多车智能取数（临时需求清单 + 组合模板）
```json
{
  "tool": "vpw_smart_extract",
  "arguments": {
    "vehicles": ["车A.json", "车B.json"],
    "fields": ["车长", "整备质量", "动力电池电量", "最高车速"],
    "rules": [
      {
        "target": "外廓尺寸(mm)",
        "sources": ["外形尺寸长", "外形尺寸宽", "外形尺寸高"],
        "template": "{0}×{1}×{2}"
      }
    ]
  }
}
```

### 受控治理两阶段提案（仅 `--allow-governance` 本地模式）
```json
{
  "tool": "vpw_governance_propose",
  "arguments": {
    "summary": "补全未归类电池品牌别名并给主推车型打关键车型标签",
    "actions": [
      {
        "type": "add_vocab_alias",
        "dim": "batteryBrand",
        "canonicalName": "宁德时代新能源科技股份有限公司",
        "alias": "宁德时代新能源",
        "reason": "归并供应商导表简称"
      },
      {
        "type": "add_tags",
        "fileName": "车A.json",
        "tags": ["关键车型"],
        "reason": "本轮投标主推车型"
      }
    ]
  }
}
```

## 2. 启动命令模式对照

- **本地只读（推荐，自动发现 VPW 最近资产库，桌面端关闭也能用）**：
  ```bash
  node /path/to/vehicle-parameter/mcp/dist/vpw-mcp.mjs
  ```
- **本地只读（显式指定库路径）**：
  ```bash
  node /path/to/vehicle-parameter/mcp/dist/vpw-mcp.mjs --library "/Users/you/车型数据库"
  ```
- **本地受控治理模式（Tier 1 标注 + Tier 2 软退役，单次上限 20 台）**：
  ```bash
  node /path/to/vehicle-parameter/mcp/dist/vpw-mcp.mjs --allow-governance --governance-scope tier1,tier2
  ```
- **远程只读模式（连接运行中的 VPW 桌面端或自建中继，永久只读）**：
  ```bash
  node /path/to/vehicle-parameter/mcp/dist/vpw-mcp.mjs --url "http://127.0.0.1:17890" --token "<device-token>"
  ```
