import { useState } from "react";
import { Pressable, View } from "react-native";
import { TextInput } from "@/components/Typography";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/lib/theme";
import { Button, Sheet, T } from "./ui";
import { MAX_OPTIONS, pollError, pollText, voteText, type Poll } from "@/shared/polls";

export function PollEditor({ close, send }: { close: () => void; send: (text: string) => Promise<unknown> }) {
  const { c } = useTheme();
  const [question,setQuestion] = useState("");
  const [options,setOptions] = useState(["",""]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const field = { backgroundColor:c.card2, color:c.text, padding:12, borderRadius:12, fontSize:16, minHeight:48 };
  async function submit() {
    const problem = pollError(question,options);
    if (problem) return setError(problem);
    if (busy) return;
    setBusy(true);
    try { await send(pollText(question, options)); close(); }
    catch { setError("Couldn’t send poll. Try again."); setBusy(false); }
  }
  return <Sheet open title="Create poll" onClose={close} footerContent={<Button title="Send poll" disabled={busy} onPress={submit}/>}>
    <T weight="600">Question</T>
    <TextInput accessibilityLabel="Question" value={question} maxLength={160} placeholder="Ask a question" placeholderTextColor={c.muted} style={field} onChangeText={setQuestion}/>
    <T weight="600">Options</T>
    {options.map((o,i) => <View key={i} style={{flexDirection:"row", alignItems:"center"}}>
      <TextInput accessibilityLabel={`Option ${i+1}`} value={o} maxLength={80} placeholder={`Option ${i+1}`} placeholderTextColor={c.muted}
        style={[field,{flex:1}]} onChangeText={text => setOptions(options.map((v,j)=>i===j?text:v))}/>
      {options.length>2 && <Pressable accessibilityRole="button" accessibilityLabel={`Remove option ${i+1}`} style={{padding:12}} onPress={()=>setOptions(options.filter((_,j)=>j!==i))}>
        <Ionicons name="close" size={20} color={c.muted}/>
      </Pressable>}
    </View>)}
    {options.length<MAX_OPTIONS && <Button variant="ghost" title="Add option" icon="add" onPress={()=>setOptions([...options,""])}/>}
    <T muted size={14}>One choice per person. Votes are visible as chat replies.</T>
    {!!error && <T weight="600">{error}</T>}
  </Sheet>;
}

export function PollCard({poll,vote}:{poll:Poll;vote?:(text:string)=>Promise<void>}) {
  const { c } = useTheme();
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  return <View style={{width:248,maxWidth:"100%",gap:8,paddingVertical:4}}>
    <T color={c.accentStrong} size={12} weight="700">POLL · SINGLE CHOICE</T>
    <T size={17} weight="700">{poll.question}</T>
    {poll.options.map((o,i)=><Pressable key={o} accessibilityRole="button" accessibilityState={{selected:poll.mine===i,disabled:!vote||busy}}
      disabled={!vote||busy} style={{minHeight:48,justifyContent:"center",gap:8}}
      onPress={async e=>{
        e.stopPropagation();setBusy(true);setFailed(false);
        try { await vote?.(voteText(poll,i)); } catch {setFailed(true);} finally {setBusy(false);}
      }}>
      <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
        <Ionicons name={poll.mine===i?"checkmark-circle":"ellipse-outline"} size={21} color={c.accentStrong}/>
        <T style={{flex:1}}>{o}</T><T weight="600">{poll.counts[i]}</T>
      </View>
      <View style={{height:5,borderRadius:4,backgroundColor:c.border}}>
        <View style={{height:5,borderRadius:4,backgroundColor:c.accentStrong,width:`${poll.counts[i]*100/(poll.total||1)}%`}}/>
      </View>
    </Pressable>)}
    <T muted size={12}>{poll.total} vote{poll.total===1?"":"s"}{vote && (poll.mine===undefined?" · Votes are public in this chat":" · Tap your choice to withdraw")}</T>
    {failed && <T>Vote failed. Try again.</T>}
  </View>;
}
