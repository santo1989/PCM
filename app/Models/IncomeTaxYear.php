<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class IncomeTaxYear extends Model
{
    protected $fillable = ['user_id', 'assessment_year', 'rules', 'data'];

    protected $casts = ['rules' => 'array', 'data' => 'array'];
}
