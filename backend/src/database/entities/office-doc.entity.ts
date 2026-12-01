import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import { TS } from "../transformers";

/**
 * Office: your own documents and spreadsheets, made and edited inside the app (phone and web).
 * kind: doc (rich text, `content` is HTML) | sheet (a Univer workbook snapshot, `content` is its JSON).
 * Only the owner sees them; a copy goes into a chat as a file when they send it.
 */
@Entity("office_docs")
@Index(["ownerId", "updatedAt"])
export class OfficeDocEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Column({ name: "owner_id", type: "varchar", length: 40 }) ownerId: string;
  @Column({ type: "varchar", length: 10 }) kind: string;
  @Column({ type: "varchar", length: 80 }) title: string;
  @Column({ type: "text", default: "" }) content: string;
  @Column({ name: "created_at", ...TS }) createdAt: number;
  @Column({ name: "updated_at", ...TS }) updatedAt: number;
}
