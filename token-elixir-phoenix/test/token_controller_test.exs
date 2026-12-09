defmodule TokenPhoenixWeb.TokenControllerTest do
  # The whole app through its router: the sign-in, the CSRF check and the token.
  use ExUnit.Case, async: false
  import Plug.Conn
  import Phoenix.ConnTest

  @endpoint TokenPhoenixWeb.Endpoint
  @passcode "correct horse battery"

  setup do
    {:ok, conn: build_conn() |> put_private(:plug_skip_csrf_protection, false)}
  end

  # Phoenix.ConnTest skips the CSRF check unless told otherwise; these tests keep it on.
  defp next(conn), do: conn |> recycle() |> put_private(:plug_skip_csrf_protection, false)

  # The CSRF token of the page, for the forms and the x-csrf-token header.
  defp csrf_of(conn) do
    [_, token] = Regex.run(~r/name="csrf-token" content="([^"]+)"/, html_response(conn, 200))
    token
  end

  defp sign_in(conn, passcode \\ @passcode) do
    page = get(conn, "/")
    csrf = csrf_of(page)

    conn =
      page
      |> next()
      |> post("/session", %{"_csrf_token" => csrf, "name" => "Aiko", "passcode" => passcode})

    {conn, csrf}
  end

  defp claims_of(token) do
    [_, payload, _] = String.split(token, ".")
    payload |> Base.url_decode64!(padding: false) |> Jason.decode!()
  end

  test "GET /healthz", %{conn: conn} do
    assert json_response(get(conn, "/healthz"), 200) == %{"ok" => true}
  end

  test "a signed-in session gets a token for the room, with the server's identity and grants", %{
    conn: conn
  } do
    {conn, _} = sign_in(conn)
    assert redirected_to(conn) == "/"

    page = conn |> next() |> get("/")
    csrf = csrf_of(page)

    res =
      page
      |> next()
      |> put_req_header("x-csrf-token", csrf)
      |> post("/api/rooms/standup/token")

    body = json_response(res, 200)
    assert get_resp_header(res, "cache-control") == ["no-store"]

    c = claims_of(body["token"])
    assert c["room"] == "standup"
    assert c["sub"] == body["identity"]
    assert c["sub"] =~ ~r/\Aguest-[0-9a-f]{8}\z/
    assert c["name"] == "Aiko"
    assert c["exp"] - c["iat"] == 600

    assert c["grants"] == %{
             "publish" => true,
             "subscribe" => true,
             "sources" => ["camera", "microphone"],
             "message" => false
           }
  end

  test "the identity stays the same for the session and is not taken from the request", %{
    conn: conn
  } do
    {conn, _} = sign_in(conn)
    page = conn |> next() |> get("/")
    csrf = csrf_of(page)

    post_token = fn c ->
      c
      |> next()
      |> put_req_header("x-csrf-token", csrf)
      |> post("/api/rooms/standup/token", %{"identity" => "admin"})
    end

    a = page |> post_token.() |> json_response(200)
    b = page |> post_token.() |> json_response(200)
    assert a["identity"] == b["identity"]
    refute a["identity"] == "admin"
  end

  test "a wrong passcode does not sign in", %{conn: conn} do
    {conn, _} = sign_in(conn, "wrong passcode!")
    assert html_response(conn, 401) =~ "Wrong passcode."
  end

  test "no token without signing in", %{conn: conn} do
    page = get(conn, "/")
    csrf = csrf_of(page)

    res =
      page
      |> next()
      |> put_req_header("x-csrf-token", csrf)
      |> post("/api/rooms/standup/token")

    assert json_response(res, 401)["error"] == "Sign in first."
  end

  test "no token without the CSRF token", %{conn: conn} do
    {conn, _} = sign_in(conn)

    assert_error_sent(403, fn ->
      conn |> next() |> post("/api/rooms/standup/token")
    end)
  end

  test "a bad room name is refused", %{conn: conn} do
    {conn, _} = sign_in(conn)
    page = conn |> next() |> get("/")
    csrf = csrf_of(page)

    res =
      page
      |> next()
      |> put_req_header("x-csrf-token", csrf)
      |> post("/api/rooms/no%20spaces/token")

    assert json_response(res, 400)["error"] =~ "room must be"
  end

  test "500 until the secret is set", %{conn: conn} do
    {conn, _} = sign_in(conn)
    page = conn |> next() |> get("/")
    csrf = csrf_of(page)
    secret = Application.fetch_env!(:token_phoenix, :api_secret)
    Application.put_env(:token_phoenix, :api_secret, "")
    on_exit(fn -> Application.put_env(:token_phoenix, :api_secret, secret) end)

    res =
      page
      |> next()
      |> put_req_header("x-csrf-token", csrf)
      |> post("/api/rooms/standup/token")

    assert json_response(res, 500)["error"] =~ "PURPLEUME_API_SECRET"
  end
end
