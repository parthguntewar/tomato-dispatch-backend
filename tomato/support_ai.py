"""Bounded tool calling with an authorization-scoped SQLite tool executor."""
import json
import logging
import math
import os
import re
import urllib.request

def tool(name, description):
    return {"type":"function","function":{"name":name,"description":description,
            "parameters":{"type":"object","properties":{},"additionalProperties":False}}}

TOOLS = [
    tool("get_order_status","Read the authorized order's current status and ETA."),
    tool("classify_delay","Read the authorized order's elapsed time and delay classification.")
]

def answers(facts):
    """Only these database-derived sentences may be returned to the customer."""
    eta = facts["eta_seconds"]
    if eta is not None:
        mins = max(1, math.ceil(eta/60))
        suffix = f" Estimated arrival in {mins} {'minute' if mins == 1 else 'minutes'}."
    else:
        suffix = ""
    status = "Your order is "+facts["status"].lower().replace("_"," ")+"."
    delay = "Current stage: "+facts["delay_reason"].replace("_"," ")+". "
    delay += ("The order has been open for over 10 minutes." if facts["late"]
              else "No order delay is currently flagged.")
    return {"status":status+suffix,"delay":delay+suffix}

def ask(question, read_facts):
    # Resolve and authorize the order before any external request or tool execution.
    initial = read_facts()
    latest = initial
    calls = []
    key = os.getenv("OPENAI_API_KEY")
    def fallback():
        if not calls:
            calls.extend(["get_order_status","classify_delay"])
        choices = answers(latest)
        intent = "delay" if re.search(r"late|delay|why",question,re.I) else "status"
        return {"answer":choices[intent],"facts":latest,"tool_calls":calls,"provider":"local"}
    if not key:
        calls.extend(["get_order_status","classify_delay"])
        return fallback()
    messages = [
        {"role":"system","content":(
            "Use the available tools to answer the authorized order question. "
            "Tool results contain allowed_answers. Your final response must be a JSON object "
            "with an answer field containing exactly one of those strings. "
            "Choose the delay answer for questions about lateness. Never invent facts.")},
        {"role":"user","content":question}
    ]
    try:
        for step in range(5):
            payload = {"model":os.getenv("SUPPORT_MODEL","gpt-4o-mini"),"messages":messages,
                       "tools":TOOLS,"tool_choice":"required" if step==0 else "auto",
                       "response_format":{"type":"json_object"}}
            req = urllib.request.Request("https://api.openai.com/v1/chat/completions",
                data=json.dumps(payload).encode(),
                headers={"Authorization":"Bearer "+key,"Content-Type":"application/json"})
            with urllib.request.urlopen(req,timeout=10) as res:
                message = json.load(res)["choices"][0]["message"]
            requested = message.get("tool_calls") or []
            if not requested:
                if not calls:
                    break
                answer = json.loads(message.get("content") or "{}").get("answer")
                if answer in answers(latest).values():
                    return {"answer":answer,"facts":latest,"tool_calls":calls,"provider":"model"}
                break
            messages.append({"role":"assistant","content":message.get("content"),"tool_calls":requested})
            for call in requested:
                fn = call["function"]
                name = fn["name"]
                try:
                    args = json.loads(fn.get("arguments") or "{}")
                except ValueError:
                    args = None
                if name not in ("get_order_status","classify_delay") or args != {}:
                    result = {"error":"Unknown tool or invalid arguments"}
                else:
                    latest = read_facts()
                    calls.append(name)
                    fields = ("status","eta_seconds") if name=="get_order_status" else (
                        "delay_reason","late","order_age_seconds","stage_age_seconds")
                    result = {k:latest[k] for k in fields}
                    result["allowed_answers"] = answers(latest)
                messages.append({"role":"tool","tool_call_id":call["id"],"content":json.dumps(result)})
    except (OSError,ValueError,KeyError,IndexError,TypeError) as exc:
        logging.warning("Support model request failed; using local fallback: %s", exc)
    return fallback()
