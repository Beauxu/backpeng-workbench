"""交易计算器：仓位计算与滚仓计算。

所有金额/价格计算使用 Decimal，前端只负责展示，避免 JS 浮点误差。
输入优先接受字符串（input.value 原样提交）；JSON 数字也会被安全转成字符串。
"""
from __future__ import annotations

from decimal import Decimal, InvalidOperation, ROUND_FLOOR, localcontext

D = Decimal
ZERO = D("0")
ONE = D("1")
HUNDRED = D("100")
PRECISION = 70


def _text(value, limit=80) -> str:
    return str(value if value is not None else "").strip()[:limit]


def _dec(value, field, errors, *, positive=False, maximum=None):
    raw = _text(value, 120)
    if raw == "":
        errors.append({"field": field, "message": "请填写数值。"})
        return None
    try:
        number = D(raw)
    except (InvalidOperation, ValueError):
        errors.append({"field": field, "message": "请输入有效数字。"})
        return None
    if not number.is_finite():
        errors.append({"field": field, "message": "数值不能为无穷大或 NaN。"})
        return None
    if positive and number <= 0:
        errors.append({"field": field, "message": "必须大于 0。"})
        return None
    if maximum is not None and number > maximum:
        errors.append({"field": field, "message": f"不能大于 {maximum}。"})
        return None
    return number


def _integer(value, field, errors, *, minimum=1, maximum=100):
    raw = _text(value, 40)
    if raw == "":
        errors.append({"field": field, "message": "请填写整数。"})
        return None
    try:
        number = D(raw)
    except (InvalidOperation, ValueError):
        errors.append({"field": field, "message": "请填写整数。"})
        return None
    if not number.is_finite() or number != number.to_integral_value():
        errors.append({"field": field, "message": "必须为整数。"})
        return None
    if number < minimum or number > maximum:
        errors.append({"field": field, "message": f"需在 {minimum}–{maximum} 之间。"})
        return None
    return int(number)


def _s(value: D) -> str:
    """Stable decimal string without scientific notation or trailing zeros."""
    if value == 0:
        return "0"
    value = value.normalize()
    text = format(value, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def _pct(value: D) -> str:
    return _s(value * HUNDRED)


def _error_result(errors):
    return {"ok": False, "errors": errors}


def _symbol(value) -> str:
    symbol = _text(value, 20).upper().replace("/", "").replace("-", "").replace("_", "")
    if symbol.endswith("USDT") and len(symbol) > 4:
        symbol = symbol[:-4]
    return symbol[:20]


def _alert(level: str, text: str) -> dict:
    return {"level": level, "text": text}


def position(payload: dict) -> dict:
    """按止损距离和双边手续费反推仓位，结果按可下单数量向下取整。"""
    errors = []
    direction = _text(payload.get("direction"), 10).lower()
    if direction not in ("long", "short"):
        errors.append({"field": "direction", "message": "请选择做多或做空。"})
        direction = "long"
    symbol = _symbol(payload.get("symbol")) or "BTC"
    if not all(ch.isalnum() for ch in symbol):
        errors.append({"field": "symbol", "message": "币种代码只能包含字母和数字。"})

    balance = _dec(payload.get("balance"), "balance", errors, positive=True)
    max_loss = _dec(payload.get("maxLoss"), "maxLoss", errors, positive=True)
    if max_loss is None and payload.get("risk") not in (None, ""):
        risk = _dec(payload.get("risk"), "risk", errors, positive=True, maximum=D("100"))
        if balance is not None and risk is not None:
            max_loss = balance * risk / HUNDRED
    entry = _dec(payload.get("entry"), "entry", errors, positive=True)
    stop = _dec(payload.get("stop"), "stop", errors, positive=True)
    target = _dec(payload.get("target"), "target", errors, positive=True)
    leverage = _dec(payload.get("leverage"), "leverage", errors, positive=True)
    fee_pct = _dec(payload.get("fee", "0.05"), "fee", errors, maximum=D("100"))
    discount_pct = _dec(payload.get("discount", "0"), "discount", errors, maximum=D("100"))

    if balance is not None and max_loss is not None and max_loss > balance:
        errors.append({"field": "maxLoss", "message": "单笔最大止损不能超过账户总额。"})
    if leverage is not None and leverage < 1:
        errors.append({"field": "leverage", "message": "杠杆不能小于 1。"})
    if fee_pct is not None and (fee_pct < 0 or fee_pct >= 100):
        errors.append({"field": "fee", "message": "单边费率需在 0% 到 100% 之间。"})
    if discount_pct is not None and fee_pct is not None and (discount_pct < 0 or discount_pct > fee_pct):
        errors.append({"field": "discount", "message": "优惠费率不能高于当前费率。"})
    if entry is not None and stop is not None:
        if stop == entry:
            errors.append({"field": "stop", "message": "止损价不能等于开仓价。"})
        elif direction == "long" and stop > entry:
            errors.append({"field": "stop", "message": "做多时止损价应低于开仓价。"})
        elif direction == "short" and stop < entry:
            errors.append({"field": "stop", "message": "做空时止损价应高于开仓价。"})
    if entry is not None and target is not None:
        if direction == "long" and target <= entry:
            errors.append({"field": "target", "message": "做多时止盈价应高于开仓价。"})
        if direction == "short" and target >= entry:
            errors.append({"field": "target", "message": "做空时止盈价应低于开仓价。"})

    if payload.get("qtyPrecision") in (None, ""):
        precision = 4 if symbol == "BTC" else 3 if symbol == "ETH" else 2
    else:
        precision = _integer(payload.get("qtyPrecision"), "qtyPrecision", errors, minimum=0, maximum=8)
    if errors:
        return _error_result(errors)

    with localcontext() as ctx:
        ctx.prec = PRECISION
        fee = fee_pct / HUNDRED
        discount = discount_pct / HUNDRED
        distance = abs(entry - stop) / entry
        reward = (target - entry) / entry if direction == "long" else (entry - target) / entry
        budget = max_loss
        cost = distance + fee * 2
        if cost <= 0:
            return _error_result([{"field": "entry", "message": "止损距离与手续费组合无效。"}])
        notional_ideal = budget / cost
        qty_ideal = notional_ideal / entry
        step = ONE.scaleb(-precision)
        qty = (qty_ideal / step).to_integral_value(rounding=ROUND_FLOOR) * step
        qty = qty.quantize(step)
        if qty <= 0:
            return _error_result([{
                "field": "qtyPrecision",
                "message": f"按 {precision} 位小数取整后数量为 0，请减小数量精度或调整参数。",
            }])

        notional = qty * entry
        margin = notional / leverage
        fees = notional * fee * 2
        loss = qty * abs(entry - stop) + fees
        price_profit = qty * (target - entry) if direction == "long" else qty * (entry - target)
        profit = price_profit - fees
        rr = profit / loss if loss > 0 else ZERO
        risk_pct = loss / balance * HUNDRED
        margin_pct = margin / balance * HUNDRED
        effective_leverage = notional / balance
        open_fee = notional * fee
        fee_savings = notional * (fee - discount) * 2
        profit_discount = profit + fee_savings

    alerts = []
    if margin > balance:
        alerts.append(_alert("error", "所需保证金超过账户总额，当前杠杆无法开仓。"))
    elif margin + open_fee > balance:
        alerts.append(_alert("error", "保证金加开仓手续费超过账户总额。"))
    elif margin_pct > D("30"):
        alerts.append(_alert("warn", "保证金占账户超过 30%。"))
    if rr < D("3"):
        alerts.append(_alert("warn", "盈亏比低于 1:3。"))
    if distance < fee * 2:
        alerts.append(_alert("warn", "止损距离小于双边手续费率，价格先被手续费吃掉。"))
    if qty_ideal != qty:
        alerts.append(_alert("info", f"数量按 {precision} 位小数向下取整，实际风险略低于计划。"))

    return {
        "ok": True,
        "symbol": symbol,
        "direction": direction,
        "qtyPrecision": precision,
        "entry": _s(entry),
        "stop": _s(stop),
        "target": _s(target),
        "budget": _s(budget),
        "riskPctPlan": _pct(budget / balance),
        "notional": _s(notional),
        "notionalIdeal": _s(notional_ideal),
        "qty": _s(qty),
        "qtyIdeal": _s(qty_ideal),
        "margin": _s(margin),
        "fees": _s(fees),
        "openFee": _s(open_fee),
        "loss": _s(loss),
        "profit": _s(profit),
        "profitDiscount": _s(profit_discount),
        "feeSavings": _s(fee_savings),
        "rr": _s(rr),
        "distancePct": _pct(distance),
        "rewardPct": _pct(reward),
        "riskPctActual": _s(risk_pct),
        "marginPct": _s(margin_pct),
        "effectiveLeverage": _s(effective_leverage),
        "alerts": alerts,
    }


ROLLING_EXCHANGES = {
    "binance": {"name": "币安", "fee": "0.05", "discount": "0.04"},
    "okx": {"name": "OKX", "fee": "0.05", "discount": "0.04"},
    "bitget": {"name": "Bitget", "fee": "0.06", "discount": "0.03"},
    "bybit": {"name": "Bybit", "fee": "0.055", "discount": "0.033"},
    "custom": {"name": "自定义", "fee": "0.05", "discount": "0.04"},
}


def rolling(payload: dict) -> dict:
    """滚仓：每一级以结算币种毛收益 +100% 为目标，手续费另计、不滚入下一级。"""
    errors = []
    mode = _text(payload.get("mode", "usdt"), 10).lower()
    if mode not in ("coin", "usdt"):
        errors.append({"field": "mode", "message": "本金类型只能是币本位或 U 本位。"})
        mode = "usdt"
    direction = _text(payload.get("direction", "long"), 10).lower()
    if direction not in ("long", "short"):
        errors.append({"field": "direction", "message": "请选择做多或做空。"})
        direction = "long"
    exchange = _text(payload.get("exchange", "binance"), 20).lower()
    if exchange not in ROLLING_EXCHANGES:
        errors.append({"field": "exchange", "message": "请选择交易所。"})
        exchange = "binance"
    coin = _symbol(payload.get("coin")) or "DOGE"
    if not all(ch.isalnum() for ch in coin):
        errors.append({"field": "coin", "message": "币种代码只能包含字母和数字。"})
    price = _dec(payload.get("price"), "price", errors, positive=True)
    capital = _dec(payload.get("capital"), "capital", errors, positive=True)
    fee_pct = _dec(payload.get("fee", ROLLING_EXCHANGES[exchange]["fee"]), "fee", errors, maximum=D("100"))
    discount_pct = _dec(payload.get("discount", ROLLING_EXCHANGES[exchange]["discount"]), "discount", errors, maximum=D("100"))
    if fee_pct is not None and (fee_pct < 0 or fee_pct >= 100):
        errors.append({"field": "fee", "message": "单边费率需在 0% 到 100% 之间。"})
    if discount_pct is not None and fee_pct is not None and (discount_pct < 0 or discount_pct > fee_pct):
        errors.append({"field": "discount", "message": "优惠费率不能高于当前费率。"})

    raw_levels = payload.get("levels")
    if not isinstance(raw_levels, list) or not raw_levels:
        errors.append({"field": "levels", "message": "至少保留一级。"})
        raw_levels = []
    if len(raw_levels) > 100:
        errors.append({"field": "levels", "message": "最多 100 级。"})
        raw_levels = raw_levels[:100]

    parsed = []
    for index, item in enumerate(raw_levels):
        if isinstance(item, dict):
            raw_lev = item.get("leverage")
            raw_entry = item.get("entry")
        else:
            raw_lev = item
            raw_entry = None
        lev = _integer(raw_lev, f"levels.{index}.leverage", errors)
        entry_override = None
        if raw_entry not in (None, ""):
            entry_override = _dec(raw_entry, f"levels.{index}.entry", errors, positive=True)
        parsed.append({"leverage": lev, "entry": entry_override})

    if errors:
        return _error_result(errors)

    with localcontext() as ctx:
        ctx.prec = PRECISION
        fee = fee_pct / HUNDRED
        discount = discount_pct / HUNDRED
        d = ONE if direction == "long" else -ONE
        principal = capital
        previous_target = price
        rows = []
        original_fee = ZERO
        discount_fee = ZERO
        original_fee_settlement = ZERO
        discount_fee_settlement = ZERO

        for index, item in enumerate(parsed):
            leverage = D(item["leverage"])
            entry = price if index == 0 else (item["entry"] or previous_target)
            if entry <= 0:
                return _error_result([{"field": f"levels.{index}.entry", "message": f"第 {index + 1} 级开仓价需大于 0。"}])
            if mode == "coin" and direction == "long" and leverage == 1:
                return _error_result([{
                    "field": f"levels.{index}.leverage",
                    "message": f"第 {index + 1} 级币本位做多 1× 无法在有限价格下使币数翻倍，请修改杠杆。",
                    "index": index,
                }])
            if mode == "usdt" and direction == "short" and leverage == 1:
                return _error_result([{
                    "field": f"levels.{index}.leverage",
                    "message": f"第 {index + 1} 级 U 本位做空 1× 的目标价为 0，无法继续。",
                    "index": index,
                }])

            ratio = leverage / (leverage - d) if mode == "coin" else ONE + d / leverage
            target = entry * ratio
            notional = principal * leverage * entry if mode == "coin" else principal * leverage
            quantity = notional / entry
            if mode == "coin":
                pnl = d * (notional / entry) * ((target - entry) / target)
            else:
                pnl = d * notional * ((target - entry) / entry)
            after_capital = principal + pnl
            if after_capital <= 0 or notional <= 0 or target <= 0:
                return _error_result([{
                    "field": "levels",
                    "message": f"第 {index + 1} 级数值超出可计算范围，请调整本金、杠杆或删除该级。",
                    "index": index,
                }])
            profit_usd = pnl * target if mode == "coin" else pnl
            after_usd = after_capital * target if mode == "coin" else after_capital
            open_value = notional / entry if mode == "coin" else notional
            close_value = notional / target if mode == "coin" else notional * ratio
            fee_original_settlement = (open_value + close_value) * fee
            fee_discount_settlement = (open_value + close_value) * discount
            fee_original_usd = notional * fee * 2 if mode == "coin" else fee_original_settlement
            fee_discount_usd = notional * discount * 2 if mode == "coin" else fee_discount_settlement

            rows.append({
                "index": index,
                "leverage": str(item["leverage"]),
                "entry": _s(entry),
                "target": _s(target),
                "movePct": _pct(ratio - ONE),
                "principal": _s(principal),
                "notional": _s(notional),
                "quantity": _s(quantity),
                "pnl": _s(pnl),
                "profitUsd": _s(profit_usd),
                "afterCapital": _s(after_capital),
                "afterUsd": _s(after_usd),
                "feeOriginal": _s(fee_original_settlement),
                "feeDiscount": _s(fee_discount_settlement),
                "feeOriginalUsd": _s(fee_original_usd),
                "feeDiscountUsd": _s(fee_discount_usd),
                "overridden": index > 0 and item["entry"] is not None,
            })
            principal = after_capital
            previous_target = target
            original_fee += fee_original_usd
            discount_fee += fee_discount_usd
            original_fee_settlement += fee_original_settlement
            discount_fee_settlement += fee_discount_settlement

        initial_usd = capital * price if mode == "coin" else capital
        final_usd = D(rows[-1]["afterUsd"])
        multiple = final_usd / initial_usd
        price_change = (previous_target / price - ONE) * HUNDRED
        net_capital = principal - discount_fee_settlement
        net_usd = net_capital * previous_target if mode == "coin" else net_capital

    return {
        "ok": True,
        "mode": mode,
        "direction": direction,
        "exchange": exchange,
        "exchangeName": ROLLING_EXCHANGES[exchange]["name"],
        "coin": coin,
        "feePct": _pct(fee),
        "discountPct": _pct(discount),
        "initialUsd": _s(initial_usd),
        "finalUsd": _s(final_usd),
        "finalCapital": _s(principal),
        "finalTarget": _s(previous_target),
        "multiple": _s(multiple),
        "priceChangePct": _s(price_change),
        "totalFeeOriginal": _s(original_fee_settlement),
        "totalFeeDiscount": _s(discount_fee_settlement),
        "totalFeeOriginalUsd": _s(original_fee),
        "totalFeeDiscountUsd": _s(discount_fee),
        "savings": _s(original_fee_settlement - discount_fee_settlement),
        "savingsUsd": _s(original_fee - discount_fee),
        "netCapital": _s(net_capital),
        "netUsd": _s(net_usd),
        "netMultiple": _s(net_usd / initial_usd),
        "rows": rows,
    }
