require "test_helper"

class ClassTest < ActionDispatch::IntegrationTest
  PASSCODE = "correct horse battery"
  NOT_FOUND = '{"error":{"code":"not_found","message":"not found"}}'.freeze

  setup { ENV["TEACHER_PASSCODE"] = PASSCODE }

  # A new browser (its own cookies). Returns the integration session.
  def browser(ip = "203.0.113.1")
    s = open_session
    s.extend(Module.new do
      define_method(:call_api) do |method, path, body = nil|
        process(method, path, params: body, as: (body ? :json : nil), env: { "REMOTE_ADDR" => ip })
        response
      end
    end)
    s
  end

  def start_class
    teacher = browser
    res = teacher.call_api(:post, "/api/teacher", { passcode: PASSCODE })
    assert_equal 200, res.status
    code = res.parsed_body["code"]
    room = claims_of(teacher.call_api(:post, "/api/token").parsed_body["token"])["room"]
    { teacher: teacher, code: code, room: room }
  end

  def join_as(code, name = "Ada")
    student = browser
    assert_equal 200, student.call_api(:post, "/api/join", { code: code, name: name }).status
    [student, token_claims(student)["sub"]]
  end

  def token_claims(who)
    claims_of(who.call_api(:post, "/api/token").parsed_body["token"])
  end

  def calls
    @purpleume.requests.map { |r| [r[:method], r[:url].delete_prefix("https://api.purpleume.com"), r[:body]] }
  end

  test "healthz and the page are served" do
    get "/healthz"
    assert_response :success
    get "/"
    assert_response :success
    assert_select "h1", "Online class"
    assert_includes response.body, "Teach a class"
  end

  test "a wrong passcode starts no class" do
    ["wrong", "", 123, nil].each do |passcode|
      assert_equal 401, browser.call_api(:post, "/api/teacher", { passcode: passcode }).status
    end
  end

  test "the teacher's token allows camera, microphone and screen in the class room" do
    c = start_class
    assert ClassStore.code?(c[:code])
    res = c[:teacher].call_api(:post, "/api/token")
    assert_includes res.headers["Cache-Control"], "no-store"
    claims = claims_of(res.parsed_body["token"])
    assert_equal [c[:room], "teacher", "Teacher", '{"role":"teacher"}'], claims.values_at("room", "sub", "name", "metadata")
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone screen], "message" => true }, claims["grants"])
    assert_equal true, claims["moderation"]
    assert_equal 600, claims["exp"] - claims["iat"]
  end

  test "a student joins with the code and gets a token that cannot publish" do
    c = start_class
    assert_equal 404, browser.call_api(:post, "/api/join", { code: "ZZZZZZ", name: "Ada" }).status
    assert_equal 400, browser.call_api(:post, "/api/join", { code: c[:code], name: "  \u0007 " }).status
    student = browser
    res = student.call_api(:post, "/api/join", { code: c[:code].downcase, name: " Ada​  Lovelace " })
    assert_equal 200, res.status
    assert_match(/online-class-session=.*httponly.*samesite=lax/i, Array(res.headers["Set-Cookie"]).join)
    claims = token_claims(student)
    assert_equal c[:room], claims["room"]
    assert_match(/\As-\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/, claims["sub"])
    assert_equal "Ada Lovelace", claims["name"]
    assert_equal({ "publish" => false, "subscribe" => true, "sources" => [], "message" => true }, claims["grants"])
    # Without a session, or with a forged one, there is no token.
    assert_equal 404, browser.call_api(:post, "/api/token").status
    forged = browser
    forged.cookies["online-class-session"] = SecureRandom.uuid
    assert_equal 404, forged.call_api(:post, "/api/token").status
  end

  test "Allow to speak lifts the mute, tells the student and gives a token that publishes" do
    c = start_class
    student, identity = join_as(c[:code])
    res = c[:teacher].call_api(:post, "/api/speak", { identity: identity, allowed: true })
    assert_equal({ "allowed" => true, "delivered" => true }, res.parsed_body)
    assert_equal [
      ["POST", "/v1/rooms/#{c[:room]}/participants/#{identity}/mute", { "muted" => false, "sources" => %w[camera microphone] }],
      ["POST", "/v1/rooms/#{c[:room]}/messages", { "topic" => "speak", "payload" => '{"allowed":true}', "to" => [identity] }]
    ], calls
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => true }, token_claims(student)["grants"])
    me = student.call_api(:get, "/api/me").parsed_body
    assert_equal ["student", true, "Ada"], me.values_at("role", "allowed", "name")

    @purpleume.requests.clear
    assert_equal 200, c[:teacher].call_api(:post, "/api/speak", { identity: identity, allowed: false }).status
    assert_equal ["POST", "/v1/rooms/#{c[:room]}/participants/#{identity}/mute", { "muted" => true, "sources" => %w[camera microphone] }], calls.first
    assert_equal false, token_claims(student)["grants"]["publish"]
  end

  test "a student who is not connected right now is reported as not delivered" do
    c = start_class
    _, identity = join_as(c[:code])
    @purpleume.answer(404, NOT_FOUND)
    @purpleume.answer(404, NOT_FOUND)
    res = c[:teacher].call_api(:post, "/api/speak", { identity: identity, allowed: true })
    assert_equal({ "allowed" => true, "delivered" => false }, res.parsed_body)
  end

  test "only the teacher of the class can allow speaking or end the class" do
    a = start_class
    b = start_class
    student, identity = join_as(a[:code])
    assert_equal 403, student.call_api(:post, "/api/speak", { identity: identity, allowed: true }).status
    # The teacher of another class.
    assert_equal 404, b[:teacher].call_api(:post, "/api/speak", { identity: identity, allowed: true }).status
    assert_equal 403, student.call_api(:post, "/api/end").status
    assert_equal 403, browser.call_api(:post, "/api/end").status
    assert_empty @purpleume.requests
  end

  test "ending the class closes the room and no more tokens are given" do
    c = start_class
    student, = join_as(c[:code])
    assert_equal 204, c[:teacher].call_api(:post, "/api/end").status
    assert_equal [["DELETE", "/v1/rooms/#{c[:room]}", nil]], calls
    assert_equal 410, student.call_api(:post, "/api/token").status
    assert_equal({ "role" => nil, "ended" => true }, student.call_api(:get, "/api/me").parsed_body)
    assert_equal 404, browser.call_api(:post, "/api/join", { code: c[:code], name: "Late" }).status
  end

  test "leaving ends the session" do
    c = start_class
    student, = join_as(c[:code])
    assert_equal 204, student.call_api(:post, "/api/leave").status
    assert_equal 404, student.call_api(:post, "/api/token").status
    assert_equal({ "role" => nil }, student.call_api(:get, "/api/me").parsed_body)
  end

  test "the passcode cannot be guessed by trying" do
    guesser = browser("198.51.100.1")
    10.times { assert_equal 401, guesser.call_api(:post, "/api/teacher", { passcode: "wrong" }).status }
    assert_equal 429, guesser.call_api(:post, "/api/teacher", { passcode: PASSCODE }).status
    # Another address still can.
    assert_equal 200, browser("198.51.100.7").call_api(:post, "/api/teacher", { passcode: PASSCODE }).status
  end

  test "without the settings healthz works and the API says what to set" do
    ENV["TEACHER_PASSCODE"] = "short"
    get "/healthz"
    assert_response :success
    post "/api/token"
    assert_response :internal_server_error
    assert_equal "Set TEACHER_PASSCODE to at least 8 characters in .env (see .env.example).", response.parsed_body["error"]
    ENV["TEACHER_PASSCODE"] = PASSCODE
    ENV["PURPLEUME_API_SECRET"] = ""
    post "/api/token"
    assert_equal "Set PURPLEUME_API_SECRET in .env (see .env.example).", response.parsed_body["error"]
  end
end
