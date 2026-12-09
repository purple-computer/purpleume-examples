require "test_helper"

# The routes, with the CSRF check on: each test reads the authenticity token
# from the page, as the browser does.
class MeetingsTest < ActionDispatch::IntegrationTest
  PASSCODE = "correct horse battery"

  def csrf_token
    css_select('meta[name="csrf-token"]').first["content"]
  end

  def create_meeting
    get root_path
    post meetings_path, params: { passcode: PASSCODE, authenticity_token: csrf_token }
    assert_response :redirect
    path = URI(response.location).path
    assert_match %r{\A/m/[a-km-np-z2-9]{10}-[0-9a-f]{12}\z}, path
    path.split("/").last
  end

  def api_post(path, body = {})
    post path, params: body.to_json,
               headers: { "Content-Type" => "application/json", "Accept" => "application/json", "X-CSRF-Token" => @csrf }
  end

  def open_meeting(id)
    get meeting_path(id)
    assert_response :success
    @csrf = csrf_token
  end

  test "GET /healthz" do
    get "/healthz"
    assert_response :success
    assert_equal "ok", response.body
  end

  test "the host passcode makes a meeting link" do
    get root_path
    post meetings_path, params: { passcode: "wrong passcode!", authenticity_token: csrf_token }
    assert_response :forbidden
    assert_includes response.body, "Wrong passcode."
    create_meeting
  end

  test "a forged form without the authenticity token is refused" do
    post meetings_path, params: { passcode: PASSCODE }
    assert_response :unprocessable_content
  end

  test "a made-up link is a 404 on the page and on the routes" do
    get meeting_path("abcdefghij-000000000000")
    assert_response :not_found
    id = create_meeting
    open_meeting(id)
    api_post join_meeting_path("abcdefghij-000000000000"), name: "Aiko"
    assert_response :not_found
    api_post meeting_token_path("abcdefghij-000000000000")
    assert_response :not_found
  end

  test "after entering a name, a token for the meeting's room with the server's identity and grants" do
    id = create_meeting
    open_meeting(id)
    api_post meeting_token_path(id)
    assert_response :unauthorized

    api_post join_meeting_path(id), name: "  "
    assert_response :bad_request
    api_post join_meeting_path(id), name: "Aiko", identity: "admin"
    assert_response :no_content

    api_post meeting_token_path(id), room: "someone-elses-room"
    assert_response :success
    assert_equal "no-store", response.headers["Cache-Control"]
    claims = claims_of(response.parsed_body["token"])
    assert_equal "meet-#{id[0, 10]}", claims["room"]
    assert_match(/\Au-[0-9a-f-]{36}\z/, claims["sub"])
    assert_equal "Aiko", claims["name"]
    assert_equal 600, claims["exp"] - claims["iat"]
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone screen], "message" => false }, claims["grants"])

    # The same person on the next request, for getToken on a reconnect.
    api_post meeting_token_path(id)
    assert_equal claims["sub"], claims_of(response.parsed_body["token"])["sub"]
  end

  test "the cookie of one meeting does not open another" do
    first = create_meeting
    second = create_meeting
    open_meeting(first)
    api_post join_meeting_path(first), name: "Aiko"
    api_post meeting_token_path(second)
    assert_response :forbidden
    assert_equal "enter your name for this meeting", response.parsed_body["error"]
  end

  test "a token request without the CSRF token is refused" do
    id = create_meeting
    open_meeting(id)
    api_post join_meeting_path(id), name: "Aiko"
    post meeting_token_path(id), headers: { "Accept" => "application/json" }
    assert_response :unprocessable_content
  end

  test "a changed cookie is no cookie" do
    id = create_meeting
    open_meeting(id)
    api_post join_meeting_path(id), name: "Aiko"
    cookies[:attendee] = "#{cookies[:attendee]}x"
    api_post meeting_token_path(id)
    assert_response :unauthorized
  end

  test "500 until the secret is set" do
    id = create_meeting
    open_meeting(id)
    secret = ENV.delete("PURPLEUME_API_SECRET")
    api_post meeting_token_path(id)
    assert_response :internal_server_error
    assert_includes response.parsed_body["error"], "PURPLEUME_API_SECRET"
  ensure
    ENV["PURPLEUME_API_SECRET"] = secret
  end
end
