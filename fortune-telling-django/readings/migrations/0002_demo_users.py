"""Made-up users for the demo: one client with a balance and two readers.

They have no password: the demo's sign-in page lets anyone be any of them.
Delete this migration (and the sign-in view) when you plug in your own users.
"""

from django.contrib.auth.hashers import make_password
from django.db import migrations

CLIENT = ("mika", "Mika", 1000)  # a balance of 10.00
READERS = [("luna", "Luna", "Tarot, relationships", 150), ("orion", "Orion", "Astrology, career", 200)]


def add(apps, schema_editor):
    User = apps.get_model("auth", "User")
    Reader = apps.get_model("readings", "Reader")
    Wallet = apps.get_model("readings", "Wallet")
    LedgerEntry = apps.get_model("readings", "LedgerEntry")
    username, name, cents = CLIENT
    client, created = User.objects.get_or_create(username=username, defaults={"first_name": name, "password": make_password(None)})
    if created:
        wallet = Wallet.objects.create(user=client, balance_cents=cents)
        LedgerEntry.objects.create(wallet=wallet, amount_cents=cents, note="demo balance")
    for username, name, specialities, rate in READERS:
        user, _ = User.objects.get_or_create(username=username, defaults={"first_name": name, "password": make_password(None)})
        Reader.objects.get_or_create(user=user, defaults={"specialities": specialities, "rate_cents": rate})


def remove(apps, schema_editor):
    names = [CLIENT[0], *(r[0] for r in READERS)]
    apps.get_model("auth", "User").objects.filter(username__in=names).delete()


class Migration(migrations.Migration):
    dependencies = [("readings", "0001_initial"), ("auth", "0012_alter_user_first_name_max_length")]
    operations = [migrations.RunPython(add, remove)]
