defmodule WebhookElixir.FlaggedTest do
  # moderation.flagged removes the participant with a ban, through a stand-in
  # for purpleUMe's REST API on a local port.
  use ExUnit.Case, async: false
  import ExUnit.CaptureLog

  defmodule FakeApi do
    import Plug.Conn

    def init(test_pid), do: test_pid

    def call(conn, test_pid) do
      conn = fetch_query_params(conn)

      send(
        test_pid,
        {:api, conn.method, conn.request_path, conn.query_params,
         get_req_header(conn, "authorization")}
      )

      send_resp(conn, 204, "")
    end
  end

  setup do
    {:ok, server} =
      Bandit.start_link(plug: {FakeApi, self()}, port: 0, ip: {127, 0, 0, 1}, startup_log: false)

    {:ok, {_ip, port}} = ThousandIsland.listener_info(server)
    base = Application.fetch_env!(:webhook_elixir, :api_base)
    Application.put_env(:webhook_elixir, :api_base, "http://127.0.0.1:#{port}")
    Application.put_env(:webhook_elixir, :api_secret, "pum_sk_test")

    on_exit(fn ->
      Application.put_env(:webhook_elixir, :api_base, base)
      Application.put_env(:webhook_elixir, :api_secret, "")
    end)

    WebhookElixir.Events.reset()
    :ok
  end

  test "the flagged participant is removed with ban=true, after the event was accepted" do
    event = %{
      "id" => "evt_f",
      "type" => "moderation.flagged",
      "created" => 1_794_787_200,
      "data" => %{
        "room" => %{"name" => "standup", "sid" => "rm_1"},
        "participant" => %{"sid" => "pa_1", "identity" => "user 42"},
        "category" => "sexual",
        "action" => "block"
      }
    }

    capture_log(fn ->
      assert WebhookElixir.Events.accept(event) == :ok

      assert_receive {:api, "DELETE", "/v1/rooms/standup/participants/user%2042",
                      %{"ban" => "true"}, ["Bearer pum_sk_test"]},
                     2_000
    end)
  end
end
