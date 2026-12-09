defmodule WebhookElixirWeb.ErrorJSON do
  @moduledoc false

  # 404, 400 and the others as {"error": "Not Found"}.
  def render(template, _assigns) do
    %{error: Phoenix.Controller.status_message_from_template(template)}
  end
end
