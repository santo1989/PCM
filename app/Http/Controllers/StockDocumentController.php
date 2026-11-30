<?php

namespace App\Http\Controllers;

use App\Services\StockDocumentImport;
use Illuminate\Http\Request;

/** Upload broker PDFs, review what the AI read, answer its questions, save. */
class StockDocumentController extends Controller
{
    private const SESSION = 'stock_documents'; // the read figures only: the files themselves are never stored

    public function index()
    {
        $docs = session(self::SESSION, []);

        return view('backend.stocks.upload', ['docs' => $docs, 'plan' => StockDocumentImport::plan($docs)]);
    }

    public function read(Request $request)
    {
        $request->validate(['files' => 'required|array|max:6', 'files.*' => 'required|file|mimes:pdf,jpg,jpeg,png|max:5120'], [], ['files.*' => 'document']);
        $docs = [];
        $errors = [];
        foreach ($request->file('files') as $file) {
            $name = mb_substr(preg_replace('/[<>&"]/', '', $file->getClientOriginalName()), 0, 100); // error messages are shown as HTML
            try {
                $docs[] = StockDocumentImport::read($file) + ['file' => $name];
            } catch (\UnexpectedValueException $e) {
                $errors[] = $name . ': ' . $e->getMessage();
            }
        }
        session([self::SESSION => $docs]);

        return redirect()->route('stocks.upload')->withErrors($errors);
    }

    public function save(Request $request)
    {
        $data = $request->validate(['items' => 'nullable|array', 'items.*' => 'array']);
        $saved = StockDocumentImport::save(session(self::SESSION, []), $data['items'] ?? []);

        return redirect()->route('stocks.upload')->withMessage($saved ? 'Saved: ' . implode('; ', $saved) . '.' : 'Nothing new was ticked, so nothing was saved.');
    }
}
