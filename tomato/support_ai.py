"""Optional model tool selection. Customer-facing facts always come from local tools."""
import json
import os
import re
import urllib.request

TOOLS = [
    {"type":"function","function":{"name":"get_order_tracking","description":"Read the authorized order status and ETA.","parameters":{"type":"object","properties":{},"additionalProperties":False}}},
    {"type":"function","function":{"name":"classify_delay","description":"Classify the current order stage and delay.","parameters":{"type":"object","properties":{},"additionalProperties":False}}}
]

def select_tools(question):
    key = os.getenv("OPENAI_API_KEY")
    if key:
        payload = {
            "model":os.getenv("SUPPORT_MODEL","gpt-4o-mini"),
            "messages":[{"role":"system","content":"Select the order support tools needed to answer the customer's question. Call both tools for delay questions."},
                        {"role":"user","content":question}],
            "tools":TOOLS,"tool_choice":"required"
        }
        req = urllib.request.Request("https://api.openai.com/v1/chat/completions",
            data=json.dumps(payload).encode(),headers={"Authorization":"Bearer "+key,"Content-Type":"application/json"})
        try:
            with urllib.request.urlopen(req,timeout=5) as res:
                msg = json.load(res)["choices"][0]["message"]
            names = [x["function"]["name"] for x in msg.get("tool_calls",[])]
            if names and all(n in ("get_order_tracking","classify_delay") for n in names):
                return list(dict.fromkeys(names)), "model"
        except (OSError,ValueError,KeyError,IndexError,TypeError):
            pass
    names = ["get_order_tracking"]
    if re.search(r"late|delay|why",question,re.I):
        names.append("classify_delay")
    return names, "local"
