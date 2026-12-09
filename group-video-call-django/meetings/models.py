import secrets

from django.db import models

# Letters and digits that are hard to mix up when read aloud.
ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"


def new_code() -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(10))


class Meeting(models.Model):
    """A meeting link. purpleUMe has no room objects to create: the room starts
    when the first person joins with a token for `room`, and ends when the
    last one leaves. Delete a meeting in the admin and its link stops working."""

    code = models.CharField(max_length=10, unique=True, default=new_code, help_text="Part of the link: /m/<code>/")
    created_at = models.DateTimeField(auto_now_add=True)

    @property
    def room(self) -> str:
        """The purpleUMe room name, made by the server from the code."""
        return f"meet-{self.code}"

    def __str__(self):
        return self.code
