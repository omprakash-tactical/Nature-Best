"""Create .env from .env.example and fill every empty secret with a random value.

Safe to re-run: existing values are never changed; only blanks are filled.
"""
import secrets
import sys
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
ENV, EXAMPLE = ROOT / ".env", ROOT / ".env.example"

GENERATED = {
    "SECRET_KEY": lambda: secrets.token_urlsafe(50),
    "JWT_SECRET": lambda: secrets.token_urlsafe(50),
    "DB_PASSWORD": lambda: secrets.token_urlsafe(18),
    "SEED_ADMIN_PASSWORD": lambda: "Adm-" + secrets.token_urlsafe(10),
    "SEED_USER_PASSWORD": lambda: "Usr-" + secrets.token_urlsafe(10),
}


def parse(text):
    out = {}
    for line in text.splitlines():
        if line.strip() and not line.lstrip().startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def main():
    created = not ENV.exists()
    lines = (ENV if ENV.exists() else EXAMPLE).read_text().splitlines()
    # add keys that are new in .env.example
    have = parse("\n".join(lines))
    for k, v in parse(EXAMPLE.read_text()).items():
        if k not in have:
            lines.append(f"{k}={v}")
    values = parse("\n".join(lines))
    filled = []
    for k, gen in GENERATED.items():
        if not values.get(k):
            values[k] = gen()
            filled.append(k)
    if not values.get("DATABASE_URL"):
        values["DATABASE_URL"] = (f"postgresql://{quote(values['DB_USER'])}:{quote(values['DB_PASSWORD'])}"
                                  f"@{values['DB_HOST']}:{values['DB_PORT']}/{quote(values['DB_NAME'])}")
        filled.append("DATABASE_URL")

    out = []
    for line in lines:
        if line.strip() and not line.lstrip().startswith("#") and "=" in line:
            k = line.split("=", 1)[0].strip()
            out.append(f"{k}={values[k]}")
        else:
            out.append(line)
    ENV.write_text("\n".join(out) + "\n")
    ENV.chmod(0o600)
    if created:
        print("Created .env (git-ignored) with new random secrets.")
    elif filled:
        print("Filled empty values in .env: " + ", ".join(filled))


if __name__ == "__main__":
    sys.exit(main())
