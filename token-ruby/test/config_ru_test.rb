# frozen_string_literal: true

require "test_helper"

# config.ru as Puma loads it: settings from ENV and the session cookie middleware.
class ConfigRuTest < Minitest::Test
  include Rack::Test::Methods

  def app
    @app ||= begin
      vars = { "PURPLEUME_API_SECRET" => SECRET, "HOST_PASSCODE" => "host passcode 123", "ROOMS" => "lobby",
               "TOKEN_MODE" => "local", "SESSION_SECRET" => "short" }
      saved = vars.keys.to_h { |k| [k, ENV.fetch(k, nil)] }
      vars.each { |k, v| ENV[k] = v }
      Rack::Builder.parse_file(File.expand_path("../config.ru", __dir__))
    ensure
      saved&.each { |k, v| ENV[k] = v }
    end
  end

  def test_sign_in_then_token_through_the_cookie
    post "/api/login", JSON.generate(name: "Aiko", passcode: "host passcode 123"), "CONTENT_TYPE" => "application/json"
    assert_equal 200, last_response.status
    cookie = last_response.headers["set-cookie"]
    assert_match(/token_ruby_session=/, cookie)
    assert_match(/httponly/i, cookie)
    post "/api/token", JSON.generate(room: "lobby"), "CONTENT_TYPE" => "application/json"
    assert_equal 200, last_response.status
    assert_equal "lobby", claims_of(JSON.parse(last_response.body)["token"])["room"]
  end
end
