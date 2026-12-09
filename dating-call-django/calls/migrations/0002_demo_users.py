"""Two made-up members, Alex and Sam, matched with each other, for the demo.

They have no password: the demo's sign-in page lets anyone be either. Delete
this migration (and the sign-in view) when you plug in your own users.
"""

from django.contrib.auth.hashers import make_password
from django.db import migrations

DEMO = [("alex", "Alex"), ("sam", "Sam")]


def add(apps, schema_editor):
    User = apps.get_model("auth", "User")
    Match = apps.get_model("calls", "Match")
    users = []
    for username, name in DEMO:
        user, _ = User.objects.get_or_create(username=username, defaults={"first_name": name, "password": make_password(None)})
        users.append(user)
    Match.objects.get_or_create(user_a=users[0], user_b=users[1])


def remove(apps, schema_editor):
    apps.get_model("auth", "User").objects.filter(username__in=[u for u, _ in DEMO]).delete()


class Migration(migrations.Migration):
    dependencies = [("calls", "0001_initial"), ("auth", "0012_alter_user_first_name_max_length")]
    operations = [migrations.RunPython(add, remove)]
