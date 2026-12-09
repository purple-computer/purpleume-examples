defmodule WebhookElixir.Events do
  @moduledoc """
  One process holds what the deliveries tell: the event ids already handled,
  and the rooms in progress with who is in them. Because one process applies
  the events one after another, a retry that arrives twice at the same moment
  is still applied once.

  This keeps everything in memory, which suits one instance on your computer.
  In production, keep the event ids under a unique index in your database
  and apply each event in the same transaction (see the README).
  """
  use GenServer
  require Logger

  # How long an event id, and a finished room or participant, is remembered.
  # purpleUMe retries for about 24 hours; resends can come later.
  @keep_seconds 7 * 24 * 3600

  def start_link(opts), do: GenServer.start_link(__MODULE__, opts, name: __MODULE__)

  @doc "`:ok` for an event seen the first time (it was applied), `:duplicate` otherwise."
  def accept(event) when is_map(event), do: GenServer.call(__MODULE__, {:accept, event})
  def accept(_not_an_event), do: {:error, :no_id}

  @doc "The rooms in progress: name, room sid, start time and participants."
  def rooms, do: GenServer.call(__MODULE__, :rooms)

  @doc "The newest `created` of the events handled, or nil."
  def newest, do: GenServer.call(__MODULE__, :newest)

  @doc "Forgets everything (tests)."
  def reset, do: GenServer.call(__MODULE__, :reset)

  @impl true
  def init(_opts) do
    :timer.send_interval(3_600_000, :prune)
    {:ok, empty()}
  end

  defp empty, do: %{seen: %{}, rooms: %{}, gone: %{}, newest: nil}

  @impl true
  def handle_call({:accept, %{"id" => id} = event}, _from, state) when is_binary(id) do
    if Map.has_key?(state.seen, id) do
      {:reply, :duplicate, state}
    else
      state = %{state | seen: Map.put(state.seen, id, now())}
      state = %{state | newest: max_created(state.newest, event["created"])}
      {:reply, :ok, apply_event(event["type"], event["data"] || %{}, event, state)}
    end
  end

  def handle_call({:accept, _event}, _from, state), do: {:reply, {:error, :no_id}, state}
  def handle_call(:rooms, _from, state), do: {:reply, Map.values(state.rooms), state}
  def handle_call(:newest, _from, state), do: {:reply, state.newest, state}
  def handle_call(:reset, _from, _state), do: {:reply, :ok, empty()}

  @impl true
  def handle_info(:prune, state) do
    cutoff = now() - @keep_seconds
    keep = fn map -> Map.reject(map, fn {_key, at} -> at < cutoff end) end
    {:noreply, %{state | seen: keep.(state.seen), gone: keep.(state.gone)}}
  end

  # Deliveries are not ordered: participant.left can come before
  # participant.joined, room.finished before room.started. What has ended is
  # remembered by its sid ("gone"), so a late start does not bring it back.
  defp apply_event("room.started", %{"room" => room}, event, state) do
    if gone?(state, room["sid"]) do
      state
    else
      update_room(state, room, &Map.put(&1, :started, event["created"]))
    end
  end

  defp apply_event("room.finished", %{"room" => %{"name" => name, "sid" => sid}}, _e, state) do
    # Only that session of the room: a new one with the same name may have started.
    rooms =
      case state.rooms[name] do
        %{sid: ^sid} -> Map.delete(state.rooms, name)
        _ -> state.rooms
      end

    %{state | rooms: rooms, gone: mark(state.gone, sid)}
  end

  defp apply_event("participant.joined", %{"room" => room, "participant" => p}, event, state) do
    if gone?(state, room["sid"]) or gone?(state, p["sid"]) do
      state
    else
      person = %{identity: p["identity"], name: p["name"], joined: event["created"]}
      state = update_room(state, room, &put_in(&1, [:participants, p["sid"]], person))
      count = map_size(state.rooms[room["name"]].participants)
      Logger.info("#{p["identity"]} joined #{room["name"]} (#{count} in the room)")
      state
    end
  end

  defp apply_event("participant.left", %{"room" => room, "participant" => p} = data, _e, state) do
    Logger.info("#{p["identity"]} left #{room["name"]}: #{data["reason"]}")

    rooms =
      case Map.fetch(state.rooms, room["name"]) do
        {:ok, r} -> Map.put(state.rooms, room["name"], drop_participant(r, p["sid"]))
        :error -> state.rooms
      end

    %{state | rooms: rooms, gone: mark(state.gone, p["sid"])}
  end

  defp apply_event("moderation.flagged", data, _event, state) do
    WebhookElixir.Flagged.handle(data)
    state
  end

  # webhook.test, track.*, usage.*, and types added later: recorded, nothing else.
  defp apply_event(type, _data, event, state) do
    Logger.info("accepted #{event["id"]} #{type}")
    state
  end

  defp update_room(state, %{"name" => name, "sid" => sid}, fun) do
    room = Map.get(state.rooms, name, %{name: name, sid: sid, started: nil, participants: %{}})
    %{state | rooms: Map.put(state.rooms, name, fun.(room))}
  end

  defp drop_participant(room, sid), do: %{room | participants: Map.delete(room.participants, sid)}

  defp gone?(_state, nil), do: false
  defp gone?(state, sid), do: Map.has_key?(state.gone, sid)

  defp mark(gone, nil), do: gone
  defp mark(gone, sid), do: Map.put(gone, sid, now())

  defp max_created(nil, created) when is_integer(created), do: created
  defp max_created(newest, created) when is_integer(created), do: max(newest, created)
  defp max_created(newest, _created), do: newest

  defp now, do: System.system_time(:second)
end
