require "test_helper"

class HostTest < ActionDispatch::IntegrationTest
  PASSCODE = "a long host passcode"

  setup { ENV["HOST_PASSCODE"] = PASSCODE }

  def browser(ip = "198.51.100.9")
    s = open_session
    s.define_singleton_method(:call_api) do |path, body = nil|
      post path, params: body, as: (body ? :json : nil), env: { "REMOTE_ADDR" => ip }
      response
    end
    s
  end

  def host
    h = browser
    assert_equal 204, h.call_api("/api/host/sign-in", { passcode: PASSCODE }).status
    h
  end

  def raised_viewer(name)
    v = browser("203.0.113.#{rand(2..250)}")
    id = claims_of(v.call_api("/api/join", { name: name }).parsed_body["token"])["sub"]
    v.call_api("/api/hand", { raised: true })
    [v, id]
  end

  test "only the passcode signs the host in" do
    ["wrong passcode", "", nil, 42].each do |p|
      assert_equal 401, browser.call_api("/api/host/sign-in", { passcode: p }).status
    end
    res = browser.call_api("/api/host/sign-in", { passcode: PASSCODE })
    assert_equal 204, res.status
    assert_match(/live-stage-host=\d+\.[\w-]+;.*httponly.*samesite=strict/i, Array(res.headers["Set-Cookie"]).join)
  end

  test "the host routes refuse no cookie, a forged one, an expired one and one from an old passcode" do
    %w[/api/host/token /api/host/whip /api/host/stage /api/host/bring /api/host/send-back].each do |path|
      assert_equal 401, browser.call_api(path).status, path
    end
    forged = browser
    forged.cookies[HostSession::COOKIE] = "#{Time.now.to_i + 3600}.AAAA"
    assert_equal 401, forged.call_api("/api/host/token").status

    session = HostSession.new(TEST_SECRET, PASSCODE)
    expired = browser
    expired.cookies[HostSession::COOKIE] = session.sign_in(PASSCODE, now: Time.now.to_i - 13.hours.to_i)
    assert_equal 401, expired.call_api("/api/host/token").status

    h = host
    ENV["HOST_PASSCODE"] = "another long passcode"
    assert_equal 401, h.call_api("/api/host/token").status
  end

  test "the host and OBS tokens" do
    h = host
    c = claims_of(h.call_api("/api/host/token").parsed_body["token"])
    assert_equal ["live-stage", "host", "Host", true, 600], [c["room"], c["sub"], c["name"], c["moderation"], c["exp"] - c["iat"]]
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => false }, c["grants"])
    whip = h.call_api("/api/host/whip").parsed_body
    assert_equal ["https://global.rtc.purpleume.com/whip", 4], [whip["server"], whip["hours"]]
    w = claims_of(whip["token"])
    assert_equal ["studio", 4 * 3600, false], [w["sub"], w["exp"] - w["iat"], w["grants"]["subscribe"]]
  end

  test "the host sees hands and the stage and brings people up" do
    h = host
    _, ada = raised_viewer("Ada")
    _, bob = raised_viewer("Bob")
    list = h.call_api("/api/host/stage").parsed_body
    assert_equal [[ada, "Ada"], [bob, "Bob"]], list["hands"].map { |v| v.values_at("id", "name") }
    assert_empty list["stage"]
    assert_equal 204, h.call_api("/api/host/bring", { viewer: ada }).status
    list = h.call_api("/api/host/stage").parsed_body
    assert_equal [bob], list["hands"].map { |v| v["id"] }
    assert_equal [ada], list["stage"].map { |v| v["id"] }
    assert_match(/\A#{ada}\.stage-/, list["stage"][0]["identity"])
    assert_equal 409, h.call_api("/api/host/bring", { viewer: ada }).status
    assert_equal 400, h.call_api("/api/host/bring", { viewer: "host" }).status
  end

  test "the stage takes three guests" do
    h = host
    ids = 4.times.map { |i| raised_viewer("V#{i}")[1] }
    ids.first(3).each { |id| assert_equal 204, h.call_api("/api/host/bring", { viewer: id }).status }
    res = h.call_api("/api/host/bring", { viewer: ids[3] })
    assert_equal [409, "the stage is full"], [res.status, res.parsed_body["error"]]
  end

  test "the passcode cannot be guessed quickly" do
    g = browser("192.0.2.1")
    10.times { assert_equal 401, g.call_api("/api/host/sign-in", { passcode: "wrong" }).status }
    res = g.call_api("/api/host/sign-in", { passcode: PASSCODE })
    assert_equal [429, "too many attempts, wait 10 minutes"], [res.status, res.parsed_body["error"]]
  end

  test "a missing or short passcode is named" do
    ENV["HOST_PASSCODE"] = ""
    assert_equal "Set HOST_PASSCODE in .env (see .env.example).", browser.call_api("/api/host/sign-in", {}).parsed_body["error"]
    ENV["HOST_PASSCODE"] = "short"
    assert_equal "HOST_PASSCODE must be at least 12 characters.", browser.call_api("/api/host/sign-in", {}).parsed_body["error"]
  end

  test "sign out clears the cookie" do
    h = host
    assert_equal 204, h.call_api("/api/host/sign-out").status
    assert_equal 401, h.call_api("/api/host/token").status
  end
end
