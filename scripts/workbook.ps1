param(
  [Parameter(Mandatory=$true)][ValidateSet('Import','Export')][string]$Mode,
  [Parameter(Mandatory=$true)][string]$Path,
  [string]$InputPath
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression

function Read-ZipXml([System.IO.Compression.ZipArchive]$Archive, [string]$Name) {
  $entry = $Archive.GetEntry($Name)
  if (-not $entry) { return $null }
  $stream = $entry.Open()
  try {
    $reader = [System.IO.StreamReader]::new($stream)
    try { [xml]$doc = $reader.ReadToEnd(); return $doc } finally { $reader.Dispose() }
  } finally { $stream.Dispose() }
}

function Convert-CellValue($Cell, $Strings) {
  $type = $Cell.GetAttribute('t')
  if ($type -eq 'inlineStr') { return (($Cell.SelectNodes('.//*[local-name()="t"]') | ForEach-Object { $_.InnerText }) -join '') }
  $valueNode = $Cell.SelectSingleNode('./*[local-name()="v"]')
  if (-not $valueNode) { return '' }
  $value = $valueNode.InnerText
  if ($type -eq 's') { return [string]$Strings[[int]$value] }
  return [string]$value
}

function Import-Workbook([string]$WorkbookPath) {
  $archive = [System.IO.Compression.ZipFile]::OpenRead($WorkbookPath)
  try {
    $workbook = Read-ZipXml $archive 'xl/workbook.xml'
    $relationships = Read-ZipXml $archive 'xl/_rels/workbook.xml.rels'
    if (-not $workbook -or -not $relationships) { throw 'This file is not a supported Excel workbook.' }
    $sharedDoc = Read-ZipXml $archive 'xl/sharedStrings.xml'
    $strings = @()
    if ($sharedDoc) {
      foreach ($item in $sharedDoc.SelectNodes('//*[local-name()="si"]')) {
        $strings += (($item.SelectNodes('.//*[local-name()="t"]') | ForEach-Object { $_.InnerText }) -join '')
      }
    }
    $sheets = @(); $rateRows = @(); $sheetCount = 0
    foreach ($sheet in $workbook.SelectNodes('//*[local-name()="sheet"]')) {
      $relationshipId = $sheet.GetAttribute('id', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')
      $relationship = $relationships.SelectSingleNode('//*[local-name()="Relationship"][@Id="' + $relationshipId + '"]')
      if (-not $relationship) { continue }
      $target = $relationship.GetAttribute('Target').TrimStart('/')
      if (-not $target.StartsWith('xl/')) { $target = 'xl/' + $target }
      $sheetDoc = Read-ZipXml $archive $target
      if (-not $sheetDoc) { continue }
      $sheetCount++
      $rows = @()
      foreach ($row in $sheetDoc.SelectNodes('//*[local-name()="sheetData"]/*[local-name()="row"]')) {
        $cells = @{}
        foreach ($cell in $row.SelectNodes('./*[local-name()="c"]')) {
          $column = [regex]::Match($cell.GetAttribute('r'), '^[A-Z]+').Value
          if ($column) { $cells[$column] = Convert-CellValue $cell $strings }
        }
        if ($cells.Count) { $rows += ,$cells }
      }
      $sheets += [ordered]@{ name = $sheet.GetAttribute('name'); rowCount = $rows.Count }
      for ($i = 0; $i -lt $rows.Count; $i++) {
        $headers = @{}; foreach ($key in $rows[$i].Keys) { $headers[$key] = [string]$rows[$i][$key] }
        $productHeader = $headers.GetEnumerator() | Where-Object { $_.Value.Trim() -match '^(PRODUCT|PRODUCT NAME|BRAND|BRAND NAME|BRAND / PRODUCT|PRODUCT / BRAND)$' } | Select-Object -First 1
        $sizeHeader = $headers.GetEnumerator() | Where-Object { $_.Value.Trim() -match '^(SIZE|PACK SIZE)$' } | Select-Object -First 1
        $rateHeader = $headers.GetEnumerator() | Where-Object { $_.Value.Trim() -match '^(MRP|RATE|PRICE|UNIT RATE|MRP / GOVERNMENT RATE|GOVERNMENT RATE)$' } | Select-Object -First 1
        if ($productHeader -and $sizeHeader -and $rateHeader) {
          for ($j = $i + 1; $j -lt $rows.Count; $j++) {
            $product = [string]$rows[$j][$productHeader.Key]
            $size = [string]$rows[$j][$sizeHeader.Key]
            $rawRate = [string]$rows[$j][$rateHeader.Key]
            if (-not $product.Trim() -and -not $size.Trim() -and -not $rawRate.Trim()) { continue }
            $quantityHeader = $headers.GetEnumerator() | Where-Object { $_.Value.Trim() -match '^(QUANTITY|QTY|STOCK)$' } | Select-Object -First 1
            $quantity = if ($quantityHeader) { [string]$rows[$j][$quantityHeader.Key] } else { '' }
            $numericRate = $null
            if ($rawRate.Trim() -match '^\d+(?:\.\d+)?$') { $numericRate = [decimal]::Parse($rawRate, [Globalization.CultureInfo]::InvariantCulture) }
            $numericQuantity = $null
            if ($quantity.Trim() -match '^\d+(?:\.\d+)?$') { $numericQuantity = [decimal]::Parse($quantity, [Globalization.CultureInfo]::InvariantCulture) }
            $rateRows += [ordered]@{ name=$product.Trim(); size=$size.Trim(); rate=$numericRate; quantity=$numericQuantity; category='Unassigned'; sourceSheet=$sheet.GetAttribute('name'); sourceRow=$j + 1; approved=$false }
          }
          break
        }
      }
    }
    if ($rateRows.Count -eq 0) { throw 'No sheet contains recognizable Product, Size, and MRP/Rate columns.' }
    return [ordered]@{ workbookName=[IO.Path]::GetFileName($WorkbookPath); sheetCount=$sheetCount; sheets=$sheets; rows=$rateRows }
  } finally { $archive.Dispose() }
}

function Write-ZipText([System.IO.Compression.ZipArchive]$Archive, [string]$Name, [string]$Text) {
  $entry = $Archive.CreateEntry($Name, [System.IO.Compression.CompressionLevel]::Optimal)
  $stream = $entry.Open()
  try {
    $writer = [System.IO.StreamWriter]::new($stream, [System.Text.UTF8Encoding]::new($false))
    try { $writer.Write($Text) } finally { $writer.Dispose() }
  } finally { $stream.Dispose() }
}

function Escape-XmlText([object]$Value) { return [System.Security.SecurityElement]::Escape([string]$Value) }

function Column-Letters([int]$Column) {
  $letters = ''; $n = $Column
  while ($n -gt 0) { $n--; $letters = [char][int](65 + ($n % 26)) + $letters; $n = [int][Math]::Floor($n / 26) }
  return $letters
}

function Export-Workbook([string]$JsonPath, [string]$OutputPath) {
  # ConvertFrom-Json -AsHashtable is only available in newer PowerShell versions.
  # Property-based lookup below works with Windows PowerShell 5.1 as well.
  $data = Get-Content -Raw -LiteralPath $JsonPath | ConvertFrom-Json
  if (-not $data.sheets -or $data.sheets.Count -eq 0) { throw 'No sheets were supplied for export.' }
  $parent = Split-Path -Parent $OutputPath
  if ($parent) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  if (Test-Path -LiteralPath $OutputPath) { Remove-Item -LiteralPath $OutputPath -Force }
  $archive = [System.IO.Compression.ZipFile]::Open($OutputPath, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    $sheetOverrides = @(); $sheetRelations = @(); $workbookSheets = @()
    for ($index = 0; $index -lt $data.sheets.Count; $index++) {
      $sheet = $data.sheets[$index]; $sheetNo = $index + 1
      $safeName = [string]$sheet.name
      if (-not $safeName) { $safeName = "Sheet $sheetNo" }
      $safeName = $safeName.Substring(0, [Math]::Min(31, $safeName.Length))
      $safeName = $safeName.Replace('&','&amp;').Replace('"','&quot;').Replace("'","&apos;").Replace('<','&lt;').Replace('>','&gt;')
      $workbookSheets += '<sheet name="' + $safeName + '" sheetId="' + $sheetNo + '" r:id="rId' + $sheetNo + '"/>'
      $sheetRelations += '<Relationship Id="rId' + $sheetNo + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + $sheetNo + '.xml"/>'
      $sheetOverrides += '<Override PartName="/xl/worksheets/sheet' + $sheetNo + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      $rowsXml = [System.Text.StringBuilder]::new()
      [void]$rowsXml.Append('<row r="1">')
      for ($column = 0; $column -lt $sheet.headers.Count; $column++) {
        $letters = Column-Letters ($column + 1)
        $value = Escape-XmlText $sheet.headers[$column]
        [void]$rowsXml.Append('<c r="' + $letters + '1" t="inlineStr"><is><t xml:space="preserve">' + $value + '</t></is></c>')
      }
      [void]$rowsXml.Append('</row>')
      $rowNo = 2
      foreach ($record in $sheet.rows) {
        [void]$rowsXml.Append('<row r="' + $rowNo + '">')
        for ($column = 0; $column -lt $sheet.headers.Count; $column++) {
          $letters = Column-Letters ($column + 1)
          $header = [string]$sheet.headers[$column]
          $recordProperty = $record.PSObject.Properties[$header]
          $value = if ($recordProperty) { $recordProperty.Value } else { $null }
          if ($null -eq $value -or [string]$value -eq '') { continue }
          if ($value -is [bool]) { $text = if ($value) { 'TRUE' } else { 'FALSE' }; $xml = '<c r="' + $letters + $rowNo + '" t="inlineStr"><is><t>' + $text + '</t></is></c>' }
          elseif ([string]$value -match '^-?\d+(?:\.\d+)?$') { $xml = '<c r="' + $letters + $rowNo + '"><v>' + $value + '</v></c>' }
          else { $escaped = Escape-XmlText $value; $xml = '<c r="' + $letters + $rowNo + '" t="inlineStr"><is><t xml:space="preserve">' + $escaped + '</t></is></c>' }
          [void]$rowsXml.Append($xml)
        }
        [void]$rowsXml.Append('</row>'); $rowNo++
      }
      $sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + $rowsXml.ToString() + '</sheetData></worksheet>'
      Write-ZipText $archive ("xl/worksheets/sheet" + $sheetNo + ".xml") $sheetXml
    }
    Write-ZipText $archive '[Content_Types].xml' ('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + ($sheetOverrides -join '') + '</Types>')
    Write-ZipText $archive '_rels/.rels' '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
    Write-ZipText $archive 'xl/_rels/workbook.xml.rels' ('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ($sheetRelations -join '') + '</Relationships>')
    Write-ZipText $archive 'xl/workbook.xml' ('<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + ($workbookSheets -join '') + '</sheets></workbook>')
  } finally { $archive.Dispose() }
}

if ($Mode -eq 'Import') {
  $result = Import-Workbook (Resolve-Path -LiteralPath $Path).Path
  $result | ConvertTo-Json -Depth 12 -Compress
} else {
  if (-not $InputPath) { throw 'InputPath is required in Export mode.' }
  Export-Workbook (Resolve-Path -LiteralPath $InputPath).Path ([IO.Path]::GetFullPath($Path))
  Write-Output 'OK'
}
