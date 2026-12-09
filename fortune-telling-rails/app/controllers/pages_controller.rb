# The three pages. Everything they show comes from /api; the server checks
# the client's cookie or the reader's session on every request they make.
class PagesController < ApplicationController
  def home; end

  def reader; end

  # /reading/:id for the client, /reader/reading/:id for the reader.
  def reading
    return head :not_found unless Readings.id?(params[:id])

    @id = params[:id]
    @role = params[:role] == "reader" ? "reader" : "client"
  end
end
