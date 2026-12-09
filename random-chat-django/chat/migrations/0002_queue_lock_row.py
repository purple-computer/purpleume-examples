from django.db import migrations


def create_lock_row(apps, schema_editor):
    apps.get_model("chat", "QueueLock").objects.get_or_create(pk=1)


class Migration(migrations.Migration):
    """The one row that chat.matchmaker locks while it changes the queue."""

    dependencies = [("chat", "0001_initial")]

    operations = [migrations.RunPython(create_lock_row, migrations.RunPython.noop)]
