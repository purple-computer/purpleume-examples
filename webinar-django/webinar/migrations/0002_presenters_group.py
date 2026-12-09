from django.db import migrations


def create_group(apps, schema_editor):
    apps.get_model("auth", "Group").objects.get_or_create(name="Presenters")


class Migration(migrations.Migration):
    """The Presenters group: its members present and approve questions (so do staff users)."""

    dependencies = [("webinar", "0001_initial"), ("auth", "0012_alter_user_first_name_max_length")]

    operations = [migrations.RunPython(create_group, migrations.RunPython.noop)]
