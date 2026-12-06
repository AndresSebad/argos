-- Pipeline de Basin: del stream al sink (tabla Iceberg en Basin Catalog, archivos Parquet en R2)
INSERT INTO incidents_sink SELECT * FROM incidents_stream;
