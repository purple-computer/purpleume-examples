"""Settings, read from the environment (.env.example lists them)."""

import hashlib
import hmac
import logging
import os
import secrets
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

# The API key secret signs connection tokens and calls the REST API. It stays
# on the server: templates and static files never see it.
PURPLEUME_API_SECRET = os.environ.get("PURPLEUME_API_SECRET", "")
# Optional: the signing secret of a webhook endpoint (whsec_...).
PURPLEUME_WEBHOOK_SECRET = os.environ.get("PURPLEUME_WEBHOOK_SECRET", "")

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
if not SECRET_KEY and PURPLEUME_API_SECRET:
    # Derived from the API key secret, so that a first deploy needs one secret.
    # Set DJANGO_SECRET_KEY of your own in production.
    SECRET_KEY = hmac.new(PURPLEUME_API_SECRET.encode(), b"webinar-django secret key v1", hashlib.sha256).hexdigest()
if not SECRET_KEY:
    logging.getLogger(__name__).warning("Set DJANGO_SECRET_KEY or PURPLEUME_API_SECRET: sessions end when the process restarts.")
    SECRET_KEY = secrets.token_hex(32)

DEBUG = os.environ.get("DJANGO_DEBUG") == "1"

ALLOWED_HOSTS = ["localhost", "127.0.0.1", *filter(None, os.environ.get("DJANGO_ALLOWED_HOSTS", "").split(","))]
CSRF_TRUSTED_ORIGINS = []
# Render and Railway tell the app its public host name, and terminate HTTPS
# in a proxy that sets X-Forwarded-Proto.
for public_host in (os.environ.get("RENDER_EXTERNAL_HOSTNAME"), os.environ.get("RAILWAY_PUBLIC_DOMAIN")):
    if public_host:
        ALLOWED_HOSTS.append(public_host)
        CSRF_TRUSTED_ORIGINS.append(f"https://{public_host}")
        SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
        SESSION_COOKIE_SECURE = True
        CSRF_COOKIE_SECURE = True

# The one room of this deployment. Set WEBINAR_ROOM to run another webinar.
WEBINAR_ROOM = os.environ.get("WEBINAR_ROOM") or "webinar"

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "webinar",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# SQLite in data/, for the example: the questions on stage, the votes and the
# attendance. Use PostgreSQL when the app runs on more than one server, or on
# a host whose disk is replaced at every deploy.
(BASE_DIR / "data").mkdir(exist_ok=True)
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "data" / "db.sqlite3",
        "OPTIONS": {"transaction_mode": "IMMEDIATE", "timeout": 10},
    }
}

# Attendees give a name, kept in their session with a random id; presenters
# sign in with a Django user. Sessions live in the database.
SESSION_COOKIE_AGE = 12 * 3600
SESSION_COOKIE_SAMESITE = "Lax"

LOGIN_URL = "login"
LOGIN_REDIRECT_URL = "index"
LOGOUT_REDIRECT_URL = "index"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedStaticFilesStorage"},
}
# WhiteNoise also serves the app's static files without collectstatic, so the
# page works with runserver and DJANGO_DEBUG unset.
WHITENOISE_USE_FINDERS = True

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "loggers": {"webinar": {"handlers": ["console"], "level": "INFO"}},
}
