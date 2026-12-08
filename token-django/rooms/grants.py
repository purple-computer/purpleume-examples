"""What each role may do in a room. Changing what viewers may do is a change
to this table, reviewed like any other code."""

from purpleume import Grants

from .models import Membership

# Written out in full: anything left out of grants is allowed. The page has no
# chat, so nobody gets the message grant.
ROLE_GRANTS = {
    Membership.Role.HOST: Grants(publish=True, subscribe=True, sources=["camera", "microphone", "screen"], message=False),
    Membership.Role.SPEAKER: Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False),
    Membership.Role.VIEWER: Grants(publish=False, subscribe=True, sources=[], message=False),
}

# Seconds a token can be used to join. People already in the call stay
# connected after that; the page's getToken asks again when it reconnects.
TOKEN_TTL = 600
