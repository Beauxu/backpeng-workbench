"""把《中国食物成分表》JSON 转成模块内的检索库（一次性构建脚本，可重跑）。

数据来源：Sanotsu/china-food-composition-data（MIT），原始导出放在
`工作台项目/artifacts/fitness-data/foods.json`（1677 条，每 100g 营养）。
本脚本只做三件事：清洗显示名、压缩分类标签、丢掉用不上的字段，
输出 `foods.json`（单行 JSON，只在服务端读，不给前端整包）。

用法：python3 modules/meal-log/build_foods.py [源文件路径]
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).with_name("foods.json")


def find_source():
    """从模块目录往上找 artifacts/fitness-data/foods.json（工作台仓库里的那份）。"""
    for parent in [HERE, *HERE.parents]:
        cand = parent / "artifacts" / "fitness-data" / "foods.json"
        if cand.exists():
            return cand
    raise SystemExit("找不到源数据 artifacts/fitness-data/foods.json，请把路径作为参数传进来。")



CATS = {
    "谷类及其制品": "谷物", "薯类淀粉及其制品": "薯粉", "干豆类及其制品": "豆类",
    "蔬菜类及其制品": "蔬菜", "菌藻类": "菌藻", "水果类及其制品": "水果",
    "畜肉类及其制品": "红肉", "禽肉类及其制品": "禽肉", "鱼虾蟹贝类": "水产",
    "蛋类及其制品": "蛋类", "乳类及其制品": "奶类", "坚果种子类": "坚果",
    "植物油": "油脂", "动物油脂类": "油脂", "其他类": "其他",
}


def clean(name):
    """去掉「（代表值）」「（代表值，全脂）」这类括号噪声，保留有用括注。"""
    def fix(match):
        inner = match.group(1)
        parts = [p.strip() for p in re.split(r"[，,、]", inner) if p.strip()]
        parts = [p for p in parts if p not in ("代表值", "代表值值")]
        return "(" + "，".join(parts) + ")" if parts else ""
    out = re.sub(r"[（(]([^（）()]*)[）)]", fix, name)
    out = re.sub(r"\s+", " ", out).strip(" ，、")
    return out or name


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else find_source()
    rows = json.loads(src.read_text(encoding="utf-8"))
    items, seen = [], set()
    for row in rows:
        name = clean(str(row.get("name") or ""))
        kcal = row.get("kcal")
        if not name or not kcal or float(kcal) <= 0 or float(kcal) > 900:
            continue
        cat_full = str(row.get("category") or "其他类-其他")
        top, _, sub = cat_full.partition("-")
        food_id = str(row.get("id") or "").strip()
        if not food_id or food_id in seen:
            continue
        seen.add(food_id)
        items.append({
            "id": food_id,
            "name": name,
            "full": str(row.get("name") or name),
            "cat": CATS.get(top, "其他"),
            "sub": sub or top,
            "kcal": round(float(kcal), 1),
            "protein": round(float(row.get("protein") or 0), 1),
            "fat": round(float(row.get("fat") or 0), 1),
            "carb": round(float(row.get("carb") or 0), 1),
            "fiber": round(float(row.get("fiber") or 0), 1),
            "edible": round(float(row.get("edible") or 100), 0),
            "rep": 1 if "代表值" in str(row.get("name") or "") else 0,
        })
    items.sort(key=lambda item: (item["cat"], -item["rep"], item["name"]))
    HERE.write_text(json.dumps(items, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"foods.json 写入 {len(items)} 条 / {HERE.stat().st_size} 字节")
    print("分类：", sorted({item["cat"] for item in items}))


if __name__ == "__main__":
    main()
