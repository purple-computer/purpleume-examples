require "test_helper"

class AgentTest < ActionDispatch::IntegrationTest
  def sign_in(name = "Mia", passcode: ENV["AGENT_PASSCODE"])
    post "/api/agent/session", params: { passcode:, name: }, as: :json
  end

  test "the passcode signs the agent in" do
    sign_in(passcode: "not it")
    assert_response :unauthorized
    sign_in
    assert_response :ok
    assert_equal "Mia", response.parsed_body["name"]
    assert response.parsed_body["csrfToken"].present?
    assert_match(/samesite=strict/i, response.headers["Set-Cookie"].to_s)
    get "/api/agent/session"
    assert_equal({ "signedIn" => true, "name" => "Mia" }, response.parsed_body)
    delete "/api/agent/session"
    get "/api/agent/session"
    assert_equal({ "signedIn" => false }, response.parsed_body)
  end

  test "the console's routes need the sign-in" do
    get "/api/agent/queue"
    assert_response :unauthorized
    post "/api/agent/accept", params: { id: "x" }, as: :json
    assert_response :unauthorized
    post "/api/agent/token", params: { id: "x" }, as: :json
    assert_response :unauthorized
  end

  test "an agent gets tokens and ends only their own call" do
    post "/api/visitor/call", params: { name: "Ana" }, as: :json, headers: { "Origin" => "https://www.example.com" }
    ticket = response.parsed_body["ticket"]
    mia = open_session
    mia.post "/api/agent/session", params: { passcode: ENV["AGENT_PASSCODE"], name: "Mia" }, as: :json
    mia.post "/api/agent/accept", params: { id: ticket }, as: :json
    assert_equal 200, mia.response.status
    mia.post "/api/agent/token", params: { id: ticket }, as: :json
    assert_equal Tickets.room_of(ticket), claims_of(mia.response.parsed_body["token"])["room"]

    leo = open_session
    leo.post "/api/agent/session", params: { passcode: ENV["AGENT_PASSCODE"], name: "Leo" }, as: :json
    leo.post "/api/agent/token", params: { id: ticket }, as: :json
    assert_equal 404, leo.response.status
    leo.post "/api/agent/end", params: { id: ticket }, as: :json
    assert_equal 404, leo.response.status
    assert_empty @api.requests
    mia.post "/api/agent/end", params: { id: ticket }, as: :json
    assert_equal [[:close, Tickets.room_of(ticket)]], @api.requests
  end

  test "a short passcode is refused with what to do" do
    ENV["AGENT_PASSCODE"], saved = "short", ENV["AGENT_PASSCODE"]
    get "/api/agent/session"
    assert_response :internal_server_error
    assert_equal "Set AGENT_PASSCODE to at least 12 characters in .env (see .env.example).", response.parsed_body["error"]
  ensure
    ENV["AGENT_PASSCODE"] = saved
  end
end
