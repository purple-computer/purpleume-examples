<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Every event received, once: the primary key on the event id is the
        // de-duplication.
        Schema::create('webhook_events', function (Blueprint $table) {
            $table->string('id', 64)->primary();
            $table->string('type', 64)->index();
            $table->unsignedBigInteger('created')->nullable()->index();
            $table->string('via', 16);
            $table->json('payload');
            $table->timestamp('received_at');
        });

        Schema::create('room_sessions', function (Blueprint $table) {
            $table->id();
            $table->string('room_sid', 64)->unique();
            $table->string('room_name', 128)->index();
            $table->timestamp('started_at')->nullable();
            $table->timestamp('finished_at')->nullable();
            $table->unsignedInteger('participant_minutes')->nullable();
            $table->timestamps();
        });

        Schema::create('attendances', function (Blueprint $table) {
            $table->id();
            $table->string('participant_sid', 64)->unique();
            $table->string('room_sid', 64)->index();
            $table->string('room_name', 128)->index();
            $table->string('identity', 128)->index();
            $table->string('name', 128)->nullable();
            $table->timestamp('joined_at')->nullable();
            $table->timestamp('left_at')->nullable();
            $table->string('leave_reason', 32)->nullable();
            $table->unsignedInteger('duration_seconds')->nullable();
            $table->timestamps();
        });

        // Laravel's database queue.
        Schema::create('jobs', function (Blueprint $table) {
            $table->id();
            $table->string('queue')->index();
            $table->longText('payload');
            $table->unsignedTinyInteger('attempts');
            $table->unsignedInteger('reserved_at')->nullable();
            $table->unsignedInteger('available_at');
            $table->unsignedInteger('created_at');
        });

        Schema::create('failed_jobs', function (Blueprint $table) {
            $table->id();
            $table->string('uuid')->unique();
            $table->text('connection');
            $table->text('queue');
            $table->longText('payload');
            $table->longText('exception');
            $table->timestamp('failed_at')->useCurrent();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('failed_jobs');
        Schema::dropIfExists('jobs');
        Schema::dropIfExists('attendances');
        Schema::dropIfExists('room_sessions');
        Schema::dropIfExists('webhook_events');
    }
};
