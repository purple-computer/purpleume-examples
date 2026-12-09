ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"

# A made-up API key secret (the one of the SDKs' test vectors): the tests make
# no request to purpleUMe.
TEST_SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8".freeze
TEST_WEBHOOK_SECRET = "whsec_test_0123456789abcdef".freeze

# Stands in for purpleUMe's REST API: records each request and answers with
# the next queued [status, body], or 204.
class FakePurpleume
  attr_reader :requests

  def initialize
    @requests = []
    @answers = []
  end

  def answer(status, body = "")
    @answers << [status, body]
  end

  def call(method, url, headers, body)
    @requests << { method: method, url: url, headers: headers, body: body && JSON.parse(body) }
    @answers.shift || [204, ""]
  end
end

module ActiveSupport
  class TestCase
    setup do
      @env_before = ENV.to_h
      ENV["PURPLEUME_API_SECRET"] = TEST_SECRET
      ENV["PURPLEUME_WEBHOOK_SECRET"] = TEST_WEBHOOK_SECRET
      Rails.cache.clear
      @purpleume = FakePurpleume.new
      Purpleume::Client.transport = @purpleume
    end

    teardown do
      ENV.replace(@env_before)
      Purpleume::Client.transport = Purpleume::Client.method(:net_http)
    end

    # The claims of a token, without checking its signature.
    def claims_of(token)
      ::JSON.parse(Base64.urlsafe_decode64(token.split(".")[1]))
    end
  end
end

PASSCODE = "interviewer passcode for tests".freeze
RECORDER_SECRET = "recorder secret for tests".freeze

# Stands in for the Go recorder: records each POST /record and answers with
# the next queued [status, body], or 200.
class FakeRecorder
  attr_reader :requests

  def initialize
    @requests = []
    @answers = []
  end

  def answer(status, body = "")
    @answers << [status, body]
  end

  def call(url, headers, body)
    @requests << { url: url, headers: headers, body: JSON.parse(body) }
    @answers.shift || [200, '{"ok":true}']
  end
end

# Requests as an interviewer, as the candidate, as the recorder and as purpleUMe.
module InterviewHelpers
  def self.included(base)
    base.setup do
      ENV["INTERVIEWER_PASSCODE"] = PASSCODE
      ENV["RECORDER_URL"] = "http://recorder.test"
      ENV["RECORDER_SECRET"] = RECORDER_SECRET
      @recorder = FakeRecorder.new
      Recorder.transport = @recorder
    end
    base.teardown do
      Recorder.transport = Recorder.method(:net_http)
    end
  end

  # A request with exactly the given cookie value (or none): each call starts a fresh session.
  def as(cookie, method, path, params = nil, headers = {})
    reset!
    headers = headers.merge("Content-Type" => "application/json")
    headers["Cookie"] = "#{Keys::COOKIE}=#{cookie}" if cookie
    send(method, path, params: params&.to_json, headers: headers)
    response
  end

  # Signs in and returns the session cookie's value.
  def sign_in(name = "Ada")
    res = as(nil, :post, "/api/session", { name: name, passcode: PASSCODE })
    assert_equal 200, res.status, res.body
    set_cookie(res)
  end

  def set_cookie(res)
    Array(res.headers["Set-Cookie"]).join("\n")[/#{Keys::COOKIE}=([^;\n]+)/o, 1]
  end

  # Schedules an interview: [id, the key of the candidate's link].
  def schedule(cookie)
    res = as(cookie, :post, "/api/interviews", { candidateName: "Grace", position: "Engineer" })
    assert_equal 200, res.status, res.body
    [res.parsed_body["id"], res.parsed_body["candidateLink"][/#k=(.+)\z/, 1]]
  end

  def token_for(cookie, id, body = {})
    as(cookie, :post, "/api/interviews/#{id}/token", body)
  end

  def stored(id)
    InterviewStore.new(Rails.cache).get(id)
  end
end
