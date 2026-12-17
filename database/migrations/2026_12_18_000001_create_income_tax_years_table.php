<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** One row per assessment year: that year's tax rules and the figures entered for its return. */
class CreateIncomeTaxYearsTable extends Migration
{
    public function up()
    {
        Schema::create('income_tax_years', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('user_id')->index();
            $table->string('assessment_year', 9); // e.g. 2026-2027
            $table->json('rules');
            $table->json('data');
            $table->timestamps();
            $table->unique(['user_id', 'assessment_year']);
        });
    }

    public function down()
    {
        Schema::dropIfExists('income_tax_years');
    }
}
