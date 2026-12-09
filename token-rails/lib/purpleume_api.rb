# frozen_string_literal: true

require "json"
require "net/http"

# The purpleUMe REST API with Net::HTTP: the API key secret as Bearer, short
# timeouts, and one error class that carries purpleUMe's error code.
class PurpleumeApi
  BASE_URL = "https://api.purpleume.com"

  class Error < StandardError
    attr_reader :status, :code

    def initialize(status, code, message)
      super("#{code}: #{message}")
      @status = status
      @code = code
    end
  end

  # transport: anything with call(method, path, body) returning [status, text].
  # Net::HTTP by default; the tests pass a stand-in.
  def initialize(secret, transport: nil)
    @secret = secret
    @transport = transport || method(:net_http)
  end

  # POST /v1/tokens. Returns the token. Without region, purpleUMe uses the
  # project's default region and checks the account and the region.
  def create_token(room:, identity:, ttl:, grants:, name: nil)
    body = { room:, identity:, ttl:, grants: }
    body[:name] = name if name.present?
    request(:post, "/v1/tokens", body).fetch("token")
  end

  private

  def request(method, path, body)
    status, text = @transport.call(method, path, body && JSON.generate(body))
    data = text.to_s.empty? ? {} : JSON.parse(text)
    return data if status.between?(200, 299)

    error = data.is_a?(Hash) && data["error"].is_a?(Hash) ? data["error"] : {}
    raise Error.new(status, error["code"] || "http_#{status}", error["message"] || "purpleUMe answered #{status}")
  rescue JSON::ParserError
    raise Error.new(status, "bad_response", "purpleUMe answered #{status} with something other than JSON")
  end

  def net_http(method, path, json)
    uri = URI.join(BASE_URL, path)
    req = (method == :post ? Net::HTTP::Post : Net::HTTP::Delete).new(uri)
    req["Authorization"] = "Bearer #{@secret}"
    req["Content-Type"] = "application/json"
    req.body = json if json
    res = Net::HTTP.start(uri.host, uri.port, use_ssl: true, open_timeout: 5, read_timeout: 10) { |http| http.request(req) }
    [res.code.to_i, res.body]
  rescue Net::OpenTimeout, Net::ReadTimeout, SocketError, SystemCallError, OpenSSL::SSL::SSLError => e
    raise Error.new(503, "unreachable", e.message)
  end
end
