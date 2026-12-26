import os
from .security import token

if __name__ == "__main__":
    secret = os.environ.get("JWT_SECRET")
    if not secret:
        raise SystemExit("Set JWT_SECRET first")
    print(token(secret,"admin","admin",3600))
