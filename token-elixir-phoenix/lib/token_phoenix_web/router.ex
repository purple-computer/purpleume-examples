defmodule TokenPhoenixWeb.Router do
  use Phoenix.Router
  import Plug.Conn
  import Phoenix.Controller

  pipeline :browser do
    plug :accepts, ["html"]
    plug :fetch_session
    plug :protect_from_forgery
    plug :put_secure_browser_headers
  end

  # The token route shares the session and the CSRF check with the pages:
  # the page sends the CSRF token in the x-csrf-token header.
  pipeline :session_api do
    plug :accepts, ["json"]
    plug :fetch_session
    plug :protect_from_forgery
  end

  get "/healthz", TokenPhoenixWeb.HealthController, :show

  scope "/", TokenPhoenixWeb do
    pipe_through :browser

    get "/", PageController, :index
    post "/session", SessionController, :create
    delete "/session", SessionController, :delete
  end

  scope "/api", TokenPhoenixWeb do
    pipe_through :session_api

    post "/rooms/:room/token", TokenController, :create
  end
end
