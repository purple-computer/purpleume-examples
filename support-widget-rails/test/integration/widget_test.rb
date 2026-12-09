require "test_helper"

class WidgetTest < ActionDispatch::IntegrationTest
  SITE = "https://www.example.com".freeze

  def widget(path, body, origin: SITE)
    post "/api/visitor/#{path}", params: body, as: :json, headers: { "Origin" => origin }
    response.parsed_body
  end

  # A signed-in agent in a session of its own.
  def agent(name = "Mia")
    open_session.tap do |s|
      s.post "/api/agent/session", params: { passcode: ENV["AGENT_PASSCODE"], name: }, as: :json
      assert_equal 200, s.response.status
    end
  end

  test "only allowed sites and this server may use the widget" do
    widget("call", { name: "Ana" }, origin: "https://evil.example")
    assert_response :forbidden
    post "/api/visitor/call", params: { name: "Ana" }, as: :json
    assert_response :forbidden
    widget("call", { name: "Ana" }, origin: "http://127.0.0.1:5500")
    assert_response :ok
    widget("call", { name: "Ana" }, origin: "http://www.example.com") # this server (the test host)
    assert_response :ok
    assert_nil response.headers["Access-Control-Allow-Origin"]
    widget("call", { name: "Ana" })
    assert_response :ok
    assert_equal SITE, response.headers["Access-Control-Allow-Origin"]
  end

  test "the preflight answers allowed sites only" do
    process :options, "/api/visitor/call", headers: { "Origin" => SITE, "Access-Control-Request-Method" => "POST" }
    assert_response :no_content
    assert_equal SITE, response.headers["Access-Control-Allow-Origin"]
    assert_equal "Content-Type", response.headers["Access-Control-Allow-Headers"]
    process :options, "/api/visitor/call", headers: { "Origin" => "https://evil.example" }
    assert_response :forbidden
    assert_nil response.headers["Access-Control-Allow-Origin"]
  end

  test "a visitor waits and gets a token once an agent answers" do
    call = widget("call", { name: "Ana\u0007", page: "#{SITE}/pricing" })
    assert_equal({ "status" => "waiting", "position" => 1 }, widget("wait", call))
    widget("wait", { ticket: call["ticket"], key: "guess" })
    assert_response :not_found

    mia = agent
    mia.get "/api/agent/queue"
    queued = mia.response.parsed_body["waiting"].sole
    assert_equal ["Ana", "#{SITE}/pricing", SITE], queued.values_at("name", "page", "site")

    mia.post "/api/agent/accept", params: { id: call["ticket"] }, as: :json
    agent_claims = claims_of(mia.response.parsed_body["token"])
    answer = widget("wait", call)
    assert_equal ["accepted", "Mia"], answer.values_at("status", "agentName")
    visitor = claims_of(answer["token"])

    assert_equal Tickets.room_of(call["ticket"]), agent_claims["room"]
    assert_equal agent_claims["room"], visitor["room"]
    assert_equal "visitor-#{call["ticket"]}", visitor["sub"]
    assert_match(/\Aagent-\h{24}\z/, agent_claims["sub"])
    assert_equal %w[camera microphone], visitor["grants"]["sources"]
    assert_equal %w[camera microphone screen], agent_claims["grants"]["sources"]
    assert_equal false, visitor["grants"]["message"]
    assert_equal 600, visitor["exp"] - visitor["iat"]
  end

  test "a page of another site is not kept" do
    call = widget("call", { name: "Ana", page: "https://other.example/x" })
    mia = agent
    mia.get "/api/agent/queue"
    assert_equal "", mia.response.parsed_body["waiting"].sole["page"]
    assert call["key"].present?
  end

  test "two agents cannot answer the same visitor" do
    call = widget("call", { name: "Ana" })
    mia = agent("Mia")
    leo = agent("Leo")
    mia.post "/api/agent/accept", params: { id: call["ticket"] }, as: :json
    assert_equal 200, mia.response.status
    leo.post "/api/agent/accept", params: { id: call["ticket"] }, as: :json
    assert_equal 409, leo.response.status
    mia.get "/api/agent/queue"
    assert_empty mia.response.parsed_body["waiting"]
  end

  test "a visitor who stops asking leaves the queue" do
    call = widget("call", { name: "Ana" })
    travel Tickets::WAIT + 1.second do
      mia = agent
      mia.get "/api/agent/queue"
      assert_empty mia.response.parsed_body["waiting"]
      mia.post "/api/agent/accept", params: { id: call["ticket"] }, as: :json
      assert_equal 409, mia.response.status
    end
  end

  test "hanging up closes the room of an answered call" do
    waiting = widget("call", { name: "Ana" })
    widget("end", waiting)
    assert_response :ok
    assert_empty @api.requests

    call = widget("call", { name: "Ben" })
    agent.post "/api/agent/accept", params: { id: call["ticket"] }, as: :json
    widget("end", call)
    assert_equal [[:close, Tickets.room_of(call["ticket"])]], @api.requests
    assert_equal "ended", widget("wait", call)["status"]
  end

  test "calls from one address are limited" do
    5.times do
      widget("call", { name: "Ana" })
      assert_response :ok
    end
    widget("call", { name: "Ana" })
    assert_response :too_many_requests
  end

  test "the widget's files and the pages" do
    get "/widget.js"
    assert_response :ok
    assert_equal "*", response.headers["Access-Control-Allow-Origin"]
    assert_includes response.body, "attachShadow"
    get "/widget/rtc.js"
    assert_response :ok
    assert_match %r{\Atext/javascript}, response.media_type
    assert_includes response.body, "PurpleumeError"
    get "/"
    assert_includes response.body, "/widget.js"
    get "/agent"
    assert_response :ok
    assert_includes response.body, "Support console"
    get "/healthz"
    assert_response :ok
  end
end
