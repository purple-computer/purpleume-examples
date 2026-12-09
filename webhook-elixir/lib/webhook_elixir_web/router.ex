defmodule WebhookElixirWeb.Router do
  use Phoenix.Router

  get "/healthz", WebhookElixirWeb.HealthController, :show

  # No session, no CSRF protection and no Accept check: purpleUMe sends none
  # of them. The signature is the authentication of this route.
  post "/webhooks/purpleume", WebhookElixirWeb.WebhookController, :create
end
