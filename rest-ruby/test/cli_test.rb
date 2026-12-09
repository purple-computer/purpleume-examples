# frozen_string_literal: true

require "test_helper"

class CliTest < Minitest::Test
  def run_cli(*argv)
    http = StandIn.new
    out = StringIO.new
    err = StringIO.new
    code = Cli.run(argv, PurpleumeApi.new("pum_sk_test", transport: http), out: out, err: err)
    [code, out.string, err.string, http.calls]
  end

  def test_commands
    assert_match(/\Astandup\t2 in the room/, run_cli("rooms")[1])
    assert_match(/ann\tAnn\tmicrophone\nbob@example.com/, run_cli("participants", "standup")[1])
    assert_equal [:delete, "/v1/rooms/standup/participants/ann", { "ban" => "true" }, nil], run_cli("remove", "standup", "ann", "--ban")[3][0]
    assert_equal({ "muted" => false, "sources" => ["microphone"] }, run_cli("unmute", "standup", "ann")[3][0][3])
    assert_equal 60, run_cli("events", "30")[1].lines.length
  end

  def test_errors_and_usage
    code, _, err, = run_cli("close", "gone")
    assert_equal [1, "not_found: The room is not open.\n"], [code, err]
    assert_equal 2, run_cli("dance")[0]
  end
end
