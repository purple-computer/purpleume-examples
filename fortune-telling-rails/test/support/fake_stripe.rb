require "socket"
require "json"
require "uri"

# A stand-in for Stripe's API on 127.0.0.1: answers the three requests this
# app makes (create a Checkout Session, capture and cancel a PaymentIntent)
# and remembers each request, its form body and its Idempotency-Key.
# Stripe.api_base points at it in the tests.
class FakeStripe
  Request = Struct.new(:method, :path, :params, :idempotency_key, :authorization)

  attr_reader :requests, :port
  attr_accessor :fail_next

  def initialize(port = 0)
    @server = TCPServer.new("127.0.0.1", port)
    @port = @server.addr[1]
    @requests = []
    @fail_next = false
    @lock = Mutex.new
    @thread = Thread.new { loop { serve(@server.accept) } rescue nil }
  end

  def url = "http://127.0.0.1:#{@port}"

  def stop
    @thread.kill
    @server.close
  end

  def last(path_part) = @lock.synchronize { @requests.reverse.find { |r| r.path.include?(path_part) } }

  private

  def serve(client)
    line = client.gets("\r\n").to_s
    method, target = line.split(" ")
    headers = {}
    while (h = client.gets("\r\n")) && h != "\r\n"
      name, value = h.split(":", 2)
      headers[name.downcase] = value.to_s.strip
    end
    body = client.read(headers["content-length"].to_i).to_s
    request = Request.new(method, target.to_s, URI.decode_www_form(body).to_h, headers["idempotency-key"], headers["authorization"])
    @lock.synchronize { @requests << request }
    status, answer = respond(request)
    data = JSON.generate(answer)
    client.write("HTTP/1.1 #{status} X\r\nContent-Type: application/json\r\nRequest-Id: req_fake\r\n" \
                 "Content-Length: #{data.bytesize}\r\nConnection: close\r\n\r\n#{data}")
  rescue StandardError
    nil
  ensure
    client&.close
  end

  def respond(request)
    if @fail_next
      @fail_next = false
      return [400, { error: { type: "invalid_request_error", message: "made-up failure" } }]
    end
    case request.path
    when %r{\A/v1/checkout/sessions\z}
      id = "cs_test_#{@requests.size}"
      [200, { id: id, object: "checkout.session", url: "https://checkout.stripe.test/#{id}" }]
    when %r{\A/v1/payment_intents/([^/]+)/capture\z}
      [200, { id: Regexp.last_match(1), object: "payment_intent", status: "succeeded", amount_received: request.params["amount_to_capture"].to_i }]
    when %r{\A/v1/payment_intents/([^/]+)/cancel\z}
      [200, { id: Regexp.last_match(1), object: "payment_intent", status: "canceled" }]
    else
      [404, { error: { type: "invalid_request_error", message: "unknown path" } }]
    end
  end
end
