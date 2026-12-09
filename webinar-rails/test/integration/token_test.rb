require "test_helper"

class TokenTest < ActionDispatch::IntegrationTest
  test "presenters publish and attendees only watch" do
    mia = presenter("Mia")
    mia.post "/api/token", as: :json
    assert_equal "presenter", mia.response.parsed_body["role"]
    p = claims_of(mia.response.parsed_body["token"])
    assert_equal "webinar-test", p["room"]
    assert_match(/\Apresenter-\h{24}\z/, p["sub"])
    assert_equal "Mia", p["name"]
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone screen], "message" => true }, p["grants"])
    assert_equal 600, p["exp"] - p["iat"]

    ana = attendee("Ana")
    ana.post "/api/token", as: :json
    assert_equal "attendee", ana.response.parsed_body["role"]
    a = claims_of(ana.response.parsed_body["token"])
    assert_equal "webinar-test", a["room"]
    assert_match(/\Aattendee-\h{12}\z/, a["sub"])
    assert_equal "Ana", a["name"]
    assert_equal({ "publish" => false, "subscribe" => true, "sources" => [], "message" => true }, a["grants"])
    # The same identity on the next request (a reconnect).
    assert_equal a["sub"], identity_of(ana)
  end

  test "the body never decides the role" do
    ana = attendee
    ana.post "/api/token", params: { role: "presenter", identity: "presenter-x" }, as: :json
    assert_equal "attendee", ana.response.parsed_body["role"]
    assert_match(/\Aattendee-/, ana.response.parsed_body["identity"])
    post "/api/token", as: :json
    assert_response :unauthorized
  end

  test "joining needs a name" do
    ["", "  ", "a" * 41, "Ana\u0007", nil].each do |name|
      post "/api/attendee", params: { name: }, as: :json
      assert_response :unprocessable_content
    end
    get "/"
    assert_includes response.body, "Your name"
    ana = attendee
    ana.get "/"
    assert_includes ana.response.body, "Ask the presenters a question"
    assert_includes ana.response.body, 'data-role="attendee"'
    mia = presenter
    mia.get "/"
    assert_includes mia.response.body, "Waiting for approval"
    assert_includes mia.response.body, "Share slides"
  end

  test "the presenter passcode, and signing out" do
    post "/api/presenter/session", params: { passcode: "wrong" }, as: :json
    assert_response :unauthorized
    post "/api/presenter/session", params: { passcode: ENV["PRESENTER_PASSCODE"], name: "Mia" }, as: :json
    assert_response :ok
    assert response.parsed_body["csrfToken"].present?
    cookie = response.headers["Set-Cookie"].to_s
    assert_match(/httponly/i, cookie)
    assert_match(/samesite=lax/i, cookie)
    delete "/api/presenter/session", as: :json
    post "/api/token", as: :json
    assert_response :unauthorized
  end

  test "changing the passcode signs the presenters out" do
    mia = presenter
    passcode = ENV["PRESENTER_PASSCODE"]
    ENV["PRESENTER_PASSCODE"] = "another passcode 456"
    mia.post "/api/token", as: :json
    assert_equal 401, mia.response.status
  ensure
    ENV["PRESENTER_PASSCODE"] = passcode
  end

  test "a short passcode is refused with what to do" do
    passcode = ENV["PRESENTER_PASSCODE"]
    ENV["PRESENTER_PASSCODE"] = "short"
    post "/api/presenter/session", params: { passcode: "short" }, as: :json
    assert_response :internal_server_error
    assert_equal "Set PRESENTER_PASSCODE to at least 12 characters in .env (see .env.example).", response.parsed_body["error"]
  ensure
    ENV["PRESENTER_PASSCODE"] = passcode
  end

  test "a missing secret says what to do" do
    ana = attendee
    secret = ENV["PURPLEUME_API_SECRET"]
    ENV["PURPLEUME_API_SECRET"] = ""
    ana.post "/api/token", as: :json
    assert_equal 500, ana.response.status
    assert_equal "Set PURPLEUME_API_SECRET in .env (see .env.example).", ana.response.parsed_body["error"]
  ensure
    ENV["PURPLEUME_API_SECRET"] = secret
  end

  test "sign-in attempts are limited" do
    10.times do
      post "/api/presenter/session", params: { passcode: "wrong" }, as: :json
      assert_response :unauthorized
    end
    post "/api/presenter/session", params: { passcode: ENV["PRESENTER_PASSCODE"] }, as: :json
    assert_response :too_many_requests
  end

  test "the JSON routes need the CSRF token" do
    # The tests turn the check off (config/environments/test.rb): here it is on.
    ActionController::Base.allow_forgery_protection = true
    post "/api/attendee", params: { name: "Ana" }, as: :json
    assert_response :unprocessable_content
    post "/api/presenter/session", params: { passcode: ENV["PRESENTER_PASSCODE"] }, as: :json
    assert_response :unprocessable_content
  ensure
    ActionController::Base.allow_forgery_protection = false
  end

  test "the secret and the passcode are not in the pages" do
    ["/", "/presenter"].each do |page|
      get page
      assert_not_includes response.body, ENV["PURPLEUME_API_SECRET"]
      assert_not_includes response.body, ENV["PRESENTER_PASSCODE"]
    end
    get "/healthz"
    assert_response :ok
  end
end
