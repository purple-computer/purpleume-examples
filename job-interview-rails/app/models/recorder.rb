require "net/http"

# The Go recorder in recorder/: a participant of your own that writes every
# track to a file. RECORDER_URL says where it runs; RECORDER_SECRET is shared
# with it in both directions.
class Recorder
  class Error < StandardError; end

  # Sends a request with Net::HTTP and returns [status, body]. The tests put a stand-in here.
  def self.net_http(url, headers, body)
    uri = URI(url)
    Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: 5, read_timeout: 10) do |http|
      response = http.post(uri.request_uri, body, headers)
      [response.code.to_i, response.body.to_s]
    end
  end
  class_attribute :transport, default: method(:net_http)

  ROOM = /\Ainterview-\h{10}\z/
  FILE = /\A[\w.@-]{1,200}\z/

  def initialize(url = ENV["RECORDER_URL"], secret = ENV["RECORDER_SECRET"])
    @url = url.to_s.chomp("/")
    @secret = secret.to_s
  end

  # Both settings are there: the URL, and a shared secret of 16 or more characters.
  def ready?
    @url.present? && @secret.length >= 16
  end

  # True when authorization is "Bearer <RECORDER_SECRET>": the recorder's report.
  def recorder?(authorization)
    ready? && authorization.is_a?(String) &&
      ActiveSupport::SecurityUtils.secure_compare(Digest::SHA256.hexdigest(authorization), Digest::SHA256.hexdigest("Bearer #{@secret}"))
  end

  # Asks the recorder to join the room. 409 means it is already recording it.
  def start(room)
    status, body = transport.call("#{@url}/record",
      { "authorization" => "Bearer #{@secret}", "content-type" => "application/json", "accept" => "application/json" },
      JSON.generate(room: room))
    raise Error, "the recorder answered #{status}: #{body.to_s[0, 300]}" unless status.between?(200, 299) || status == 409
  rescue SystemCallError, IOError, Net::OpenTimeout, Net::ReadTimeout, SocketError, OpenSSL::SSL::SSLError => e
    raise Error, e.message
  end

  # The recorder's report, checked: its room and plain file names.
  # Returns { room:, files:, error: } or nil.
  def self.parse_report(body)
    return nil unless body.is_a?(Hash) && ROOM.match?(body["room"].to_s) && body["room"].is_a?(String)

    files = body["files"]
    return nil unless files.is_a?(Array) && files.size <= 100 && files.all? { |f| f.is_a?(String) && FILE.match?(f) }

    error = body["error"].is_a?(String) && body["error"].present? ? body["error"][0, 500] : nil
    { room: body["room"], files: files, error: error }
  end
end
